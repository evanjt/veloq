package link

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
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

// Answer is the reply to one ask: its result, the frames and bytes it arrived in, and the time from send to reply.
type Answer struct {
	Result json.RawMessage
	Frames int
	Wire   int
	Took   time.Duration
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
	Phone    string
	mu       sync.Mutex
	protocol uint32
	nextID   uint32
	frames   Reassembler
	waiting  map[uint32]chan outcome
	farewell Farewell
	failure  error
	opened   chan struct{}
	lost     chan struct{}
	dropOnce sync.Once
}

// Offer makes the offer the phone answers, with every candidate gathered, and returns it as the text to send.
func Offer(identity Identity) (*Connection, string, error) {
	pc, err := webrtc.NewPeerConnection(webrtc.Configuration{
		Certificates: []webrtc.Certificate{identity.Certificate},
		ICEServers:   []webrtc.ICEServer{{URLs: []string{STUNServer}}},
	})
	if err != nil {
		return nil, "", err
	}
	c := &Connection{
		pc:       pc,
		protocol: ProtocolVersion,
		waiting:  map[uint32]chan outcome{},
		opened:   make(chan struct{}),
		lost:     make(chan struct{}),
	}
	channel, err := pc.CreateDataChannel(Channel, nil)
	if err != nil {
		pc.Close()
		return nil, "", err
	}
	c.channel = channel
	channel.OnOpen(func() { close(c.opened) })
	channel.OnMessage(c.receive)
	channel.OnClose(c.drop)
	pc.OnConnectionStateChange(func(state webrtc.PeerConnectionState) {
		if state == webrtc.PeerConnectionStateFailed || state == webrtc.PeerConnectionStateClosed {
			c.drop()
		}
	})
	offer, err := pc.CreateOffer(nil)
	if err != nil {
		pc.Close()
		return nil, "", err
	}
	gathered := webrtc.GatheringCompletePromise(pc)
	if err := pc.SetLocalDescription(offer); err != nil {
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
}

// Send sends one ask and returns before its answer comes back, so several can be in flight.
func (c *Connection) Send(method string, params any, versioned bool) (*Pending, error) {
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

	text, err := json.Marshal(request{ID: id, Method: method, Params: params, Protocol: protocol})
	if err == nil {
		err = c.channel.SendText(string(text))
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
		return got.Answer, got.err
	case <-p.c.lost:
		p.c.forget(p.id)
		return Answer{}, p.c.lostError()
	case <-time.After(wait):
		p.c.forget(p.id)
		return Answer{}, ErrTimedOut
	}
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
	default:
		got.Result = msg.Result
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
