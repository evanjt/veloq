package link

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"strings"
	"sync"
	"time"

	"github.com/pion/webrtc/v4"
)

// Channel is the label of the data channel the client opens.
const Channel = "veloq"

// STUNServer reports the client's public address, the one the phone's candidates also use.
const STUNServer = "stun:stun.cloudflare.com:3478"

// Identity is the certificate a client presents, kept as PEM between runs.
type Identity struct {
	Certificate webrtc.Certificate
	PEM         string
}

// NewIdentity makes a certificate for this client.
func NewIdentity() (Identity, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return Identity{}, err
	}
	cert, err := webrtc.GenerateCertificate(key)
	if err != nil {
		return Identity{}, err
	}
	return identityOf(*cert)
}

// IdentityFromPEM reads a certificate and its private key kept as PEM.
func IdentityFromPEM(text string) (Identity, error) {
	cert, err := webrtc.CertificateFromPEM(text)
	if err != nil {
		return Identity{}, err
	}
	return identityOf(*cert)
}

func identityOf(cert webrtc.Certificate) (Identity, error) {
	text, err := cert.PEM()
	if err != nil {
		return Identity{}, err
	}
	return Identity{Certificate: cert, PEM: text}, nil
}

// Fingerprint is the certificate's fingerprint in the spelling the phone pins.
func (i Identity) Fingerprint() (string, error) {
	fingerprints, err := i.Certificate.GetFingerprints()
	if err != nil {
		return "", err
	}
	spelled, ok := Spell(fingerprints[0].Algorithm + " " + fingerprints[0].Value)
	if !ok {
		return "", errors.New("the certificate has no fingerprint")
	}
	return spelled, nil
}

// Answer is the reply to one ask: its result and the digest of its text, the frames and bytes it arrived in, and the time from send to reply.
// A reply that is same carries no result: the result held for the ask stands, and Same is set.
type Answer struct {
	Result json.RawMessage
	Digest string
	Same   bool
	Frames int
	Wire   int
	Took   time.Duration
}

// held is the result a connection keeps for one read: its digest, as the reply carried it, and the result.
type held struct {
	digest string
	result json.RawMessage
}

// outcome is what a reply delivers to the call waiting on its ask.
type outcome struct {
	Answer
	err error
}

// Connection is a client's link to one phone.
type Connection struct {
	pc       *webrtc.PeerConnection
	channel  *webrtc.DataChannel
	sendText func(string) error
	Phone    string
	mu       sync.Mutex
	protocol uint32
	nextID   uint32
	frames   Reassembler
	waiting  map[uint32]chan outcome
	holds    map[string]held
	farewell Farewell
	failure  error
	opened   chan struct{}
	lost     chan struct{}
	dropOnce sync.Once
}

// Offer makes the offer the phone answers, with every candidate gathered, and returns it as the text to send.
func Offer(identity Identity, endpoints Endpoints) (*Connection, string, error) {
	return offer(identity, []webrtc.ICEServer{{URLs: []string{endpoints.STUNURL()}}})
}

// offer is Offer with the ICE servers named. A direct link names none, so no public server is asked.
func offer(identity Identity, servers []webrtc.ICEServer) (*Connection, string, error) {
	pc, err := webrtc.NewPeerConnection(webrtc.Configuration{
		Certificates: []webrtc.Certificate{identity.Certificate},
		ICEServers:   servers,
	})
	if err != nil {
		return nil, "", err
	}
	c := &Connection{
		pc:       pc,
		protocol: ProtocolVersion,
		waiting:  map[uint32]chan outcome{},
		holds:    map[string]held{},
		opened:   make(chan struct{}),
		lost:     make(chan struct{}),
	}
	channel, err := pc.CreateDataChannel(Channel, nil)
	if err != nil {
		pc.Close()
		return nil, "", err
	}
	c.channel = channel
	c.sendText = channel.SendText
	channel.OnOpen(func() { close(c.opened) })
	channel.OnMessage(c.receive)
	channel.OnClose(c.drop)
	pc.OnConnectionStateChange(func(state webrtc.PeerConnectionState) {
		if state == webrtc.PeerConnectionStateFailed || state == webrtc.PeerConnectionStateClosed {
			c.drop()
		}
	})
	created, err := pc.CreateOffer(nil)
	if err != nil {
		pc.Close()
		return nil, "", err
	}
	gathered := webrtc.GatheringCompletePromise(pc)
	if err := pc.SetLocalDescription(created); err != nil {
		pc.Close()
		return nil, "", err
	}
	select {
	case <-gathered:
	case <-time.After(GatherWait):
		pc.Close()
		return nil, "", ErrTimedOut
	}
	text, err := json.Marshal(pc.LocalDescription())
	if err != nil {
		pc.Close()
		return nil, "", err
	}
	return c, string(text), nil
}

// GatherWait is how long gathering the offer's candidates may take.
const GatherWait = 20 * time.Second

// AcceptAnswer applies the phone's answer. With expected set, an answer from another certificate is refused.
func (c *Connection) AcceptAnswer(text, expected string) (string, error) {
	var desc webrtc.SessionDescription
	if err := json.Unmarshal([]byte(text), &desc); err != nil {
		return "", fmt.Errorf("the phone's answer was refused: %w", err)
	}
	if desc.Type != webrtc.SDPTypeAnswer {
		return "", errors.New("the phone's answer was refused: it is not an answer")
	}
	phone, found := OfferedFingerprint(desc.SDP)
	if !found {
		return "", errors.New("the phone's answer was refused: no fingerprint")
	}
	if expected != "" && expected != phone {
		return "", errors.New("the phone's answer was refused: another phone answered")
	}
	if err := c.pc.SetRemoteDescription(desc); err != nil {
		return "", fmt.Errorf("the phone's answer was refused: %w", err)
	}
	c.Phone = phone
	return phone, nil
}

// Direct makes a connection to the phone listening at address, with no relay and no ICE server. The phone's description is written here from the pairing secret and set as the answer, so nothing is exchanged before the DTLS handshake.
func Direct(identity Identity, secret []byte, phone string, address netip.AddrPort) (*Connection, error) {
	fingerprint, err := identity.Fingerprint()
	if err != nil {
		return nil, err
	}
	c, text, err := offer(identity, nil)
	if err != nil {
		return nil, err
	}
	var local webrtc.SessionDescription
	if err := json.Unmarshal([]byte(text), &local); err != nil {
		c.Close()
		return nil, err
	}
	description := DirectDescription(DirectCredentialsFor(secret, fingerprint, phone), phone, address, midOf(local.SDP))
	if err := c.pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeAnswer, SDP: description}); err != nil {
		c.Close()
		return nil, fmt.Errorf("the phone's description was refused: %w", err)
	}
	c.Phone = phone
	return c, nil
}

// midOf is the media id an SDP names, which a direct description repeats. "0" when it names none.
func midOf(sdp string) string {
	for _, line := range strings.Split(sdp, "\n") {
		if mid, found := strings.CutPrefix(strings.TrimSpace(line), "a=mid:"); found {
			return mid
		}
	}
	return "0"
}

// Open waits for the data channel to open.
func (c *Connection) Open(wait time.Duration) error {
	select {
	case <-c.opened:
		return nil
	case <-c.lost:
		return c.lostError()
	case <-time.After(wait):
		return ErrTimedOut
	}
}

// Close ends the connection.
func (c *Connection) Close() error {
	return c.pc.Close()
}

// Hello is what the phone said about itself in link.hello.
type Hello struct {
	Protocol uint32   `json:"protocol"`
	App      string   `json:"app"`
	Device   string   `json:"device"`
	Methods  []string `json:"methods"`
	Direct   *struct {
		Address string `json:"address"`
		Port    int    `json:"port"`
	} `json:"direct"`
}

// DirectAddress is where the phone's direct listener is open, when the hello names a valid address.
func (h Hello) DirectAddress() (netip.AddrPort, bool) {
	if h.Direct == nil || h.Direct.Port < 1 || h.Direct.Port > 65535 {
		return netip.AddrPort{}, false
	}
	ip, err := netip.ParseAddr(h.Direct.Address)
	if err != nil {
		return netip.AddrPort{}, false
	}
	return netip.AddrPortFrom(ip, uint16(h.Direct.Port)), true
}

// Hello says hello as tool and speaks the version the two share.
func (c *Connection) Hello(tool, version string, wait time.Duration) (Hello, error) {
	got, err := c.ask("link.hello", helloParams(tool, version), wait, false)
	if err != nil {
		return Hello{}, err
	}
	var hello Hello
	if err := json.Unmarshal(got.Result, &hello); err != nil {
		return Hello{}, fmt.Errorf("the phone sent what could not be read: %w", err)
	}
	c.mu.Lock()
	c.protocol = ProtocolVersion
	if hello.Protocol != 0 {
		c.protocol = hello.Protocol
	}
	c.mu.Unlock()
	return hello, nil
}

// Read makes a read the connection keeps and waits for its answer. See SendRead.
func (c *Connection) Read(method string, params any, wait time.Duration) (Answer, error) {
	pending, err := c.SendRead(method, params)
	if err != nil {
		return Answer{}, err
	}
	return pending.Wait(wait)
}

// SendRead sends a read the connection keeps and returns before its answer comes back. Asked again with the same method
// and arguments, it carries the digest of the result it holds as its have, and a phone that finds that result unchanged
// answers same, which Wait turns into the held result.
func (c *Connection) SendRead(method string, params any) (*Pending, error) {
	arguments, err := json.Marshal(params)
	if err != nil {
		return nil, err
	}
	name := method + " " + string(arguments)
	c.mu.Lock()
	kept, found := c.holds[name]
	c.mu.Unlock()
	have := ""
	if found {
		have = kept.digest
	}
	pending, err := c.send(method, params, true, have)
	if err != nil {
		return nil, err
	}
	pending.hold = &hold{name: name, method: method, kept: kept, found: found}
	return pending, nil
}

// Ask makes one read in the version the hello agreed and waits for its answer.
func (c *Connection) Ask(method string, params any, wait time.Duration) (Answer, error) {
	return c.ask(method, params, wait, true)
}

// AskUnversioned makes an ask the phone answers in its oldest format, as pairing and hello are.
func (c *Connection) AskUnversioned(method string, params any, wait time.Duration) (Answer, error) {
	return c.ask(method, params, wait, false)
}

func (c *Connection) ask(method string, params any, wait time.Duration, versioned bool) (Answer, error) {
	pending, err := c.Send(method, params, versioned)
	if err != nil {
		return Answer{}, err
	}
	return pending.Wait(wait)
}

// Pending is an ask sent whose answer has not been read yet.
type Pending struct {
	c       *Connection
	id      uint32
	started time.Time
	answer  chan outcome
	hold    *hold
}

// hold is the result a read keeps: the name it is held under, what was held when it was sent, and whether anything was.
type hold struct {
	name, method string
	kept         held
	found        bool
}

// Send sends one ask and returns before its answer comes back, so several can be in flight.
func (c *Connection) Send(method string, params any, versioned bool) (*Pending, error) {
	return c.send(method, params, versioned, "")
}

func (c *Connection) send(method string, params any, versioned bool, have string) (*Pending, error) {
	c.mu.Lock()
	c.nextID++
	id := c.nextID
	waiting := make(chan outcome, 1)
	c.waiting[id] = waiting
	protocol := uint32(0)
	if versioned {
		protocol = c.protocol
	}
	c.mu.Unlock()

	text, err := json.Marshal(request{ID: id, Method: method, Params: params, Protocol: protocol, Have: have})
	if err == nil {
		err = c.sendText(string(text))
	}
	if err != nil {
		c.forget(id)
		return nil, err
	}
	return &Pending{c: c, id: id, started: time.Now(), answer: waiting}, nil
}

// Wait returns the answer to the ask, or why it cannot come within wait.
func (p *Pending) Wait(wait time.Duration) (Answer, error) {
	select {
	case got := <-p.answer:
		got.Took = time.Since(p.started)
		if got.err == nil && p.hold != nil {
			return p.c.settle(p.hold, got.Answer)
		}
		return got.Answer, got.err
	case <-p.c.lost:
		p.c.forget(p.id)
		return Answer{}, p.c.lostError()
	case <-time.After(wait):
		p.c.forget(p.id)
		return Answer{}, ErrTimedOut
	}
}

// settle holds a read's answer: a same answer gives back what was held when the read was sent, and any other answer is held.
func (c *Connection) settle(h *hold, answer Answer) (Answer, error) {
	if answer.Same {
		if !h.found {
			return Answer{}, fmt.Errorf("%s: the phone answered same with nothing held", h.method)
		}
		answer.Result, answer.Digest = h.kept.result, h.kept.digest
		return answer, nil
	}
	c.mu.Lock()
	c.holds[h.name] = held{digest: answer.Digest, result: answer.Result}
	c.mu.Unlock()
	return answer, nil
}

func (c *Connection) forget(id uint32) {
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.waiting, id)
}

// receive takes one message from the channel: text for an event or an unframed reply, binary for a framed reply.
func (c *Connection) receive(message webrtc.DataChannelMessage) {
	if message.IsString {
		c.read(string(message.Data), 0, false, 1, len(message.Data))
		return
	}
	c.mu.Lock()
	reply, err := c.frames.Push(message.Data)
	c.mu.Unlock()
	if err != nil {
		c.fail(err)
		return
	}
	if reply != nil {
		c.read(reply.Text, reply.ID, true, reply.Frames, reply.Wire)
	}
}

// read hands a reply to the ask it answers. Events and replies that name no ask are dropped.
func (c *Connection) read(text string, framedID uint32, framed bool, frames, wire int) {
	var msg wireMessage
	if err := json.Unmarshal([]byte(text), &msg); err != nil {
		return
	}
	if msg.Event == "farewell" {
		c.mu.Lock()
		c.farewell = Farewell(msg.Reason)
		c.mu.Unlock()
		c.drop()
		return
	}
	id := msg.ID
	if framed {
		id = framedID
	}
	var got outcome
	switch {
	case msg.Error == versionError:
		got.err = Refused{Min: msg.MinProtocol, Max: msg.MaxProtocol}
	case msg.Error != "":
		got.err = RemoteError(msg.Error)
	case msg.Same:
		got.Same = true
	default:
		got.Result = msg.Result
		got.Digest = resultDigest(string(msg.Result))
	}
	got.Frames, got.Wire = frames, wire

	c.mu.Lock()
	defer c.mu.Unlock()
	if waiting, found := c.waiting[id]; found && id != 0 {
		delete(c.waiting, id)
		waiting <- got
	}
}

// fail ends the connection because the phone sent what could not be read.
func (c *Connection) fail(err error) {
	c.mu.Lock()
	if c.failure == nil {
		c.failure = fmt.Errorf("the phone sent what could not be read: %w", err)
	}
	c.mu.Unlock()
	c.drop()
}

func (c *Connection) drop() {
	c.dropOnce.Do(func() { close(c.lost) })
}

func (c *Connection) lostError() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.failure != nil {
		return c.failure
	}
	return errors.New(c.farewell.Advice())
}
