package link

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

// Exchange moves the offer to the phone waiting in room and returns its answer.
type Exchange func(room, offer string, wait time.Duration) (string, error)

// Settings is what a run calls itself and how long it waits.
type Settings struct {
	Name    string
	Version string
	Wait    time.Duration
}

const (
	channelWait   = 15 * time.Second
	reconnectWait = 20 * time.Second
	pollEvery     = 500 * time.Millisecond
)

// Pair links this computer to the phone. show is handed the invitation text to draw as a QR code.
func Pair(exchange Exchange, settings Settings, now time.Time, show func(string)) (Saved, *Connection, Hello, error) {
	identity, err := NewIdentity()
	if err != nil {
		return Saved{}, nil, Hello{}, err
	}
	fingerprint, err := identity.Fingerprint()
	if err != nil {
		return Saved{}, nil, Hello{}, err
	}
	room, secret, invitation, err := invite(fingerprint, now)
	if err != nil {
		return Saved{}, nil, Hello{}, err
	}
	show(invitation)

	conn, offer, err := Offer(identity)
	if err != nil {
		return Saved{}, nil, Hello{}, err
	}
	closeOnError := func(err error) (Saved, *Connection, Hello, error) {
		conn.Close()
		return Saved{}, nil, Hello{}, err
	}
	answer, err := exchange(room, offer, PairingTTL*time.Second)
	if err != nil {
		return closeOnError(err)
	}
	phone, err := conn.AcceptAnswer(answer, "")
	if err != nil {
		return closeOnError(err)
	}
	if err := conn.Open(channelWait); err != nil {
		return closeOnError(err)
	}
	if err := proveBoth(conn, settings, secret, fingerprint, phone); err != nil {
		return closeOnError(err)
	}
	hello, err := conn.Hello(settings.Name, settings.Version, settings.Wait)
	if err != nil {
		return closeOnError(err)
	}
	return Saved{Certificate: identity.PEM, Secret: EncodeSecret(secret), Phone: phone}, conn, hello, nil
}

// invite makes the room, the one-time secret and the text the QR code carries.
func invite(fingerprint string, now time.Time) (string, []byte, string, error) {
	roomBytes := make([]byte, 16)
	secret := make([]byte, SecretBytes)
	if _, err := rand.Read(roomBytes); err != nil {
		return "", nil, "", err
	}
	if _, err := rand.Read(secret); err != nil {
		return "", nil, "", err
	}
	room := EncodeSecret(roomBytes)
	text, err := json.Marshal(map[string]any{
		"v":      2,
		"room":   room,
		"secret": EncodeSecret(secret),
		"fp":     fingerprint,
		"exp":    now.Unix() + PairingTTL,
		"kind":   "computer",
		"scope":  []string{"read"},
	})
	return room, secret, string(text), err
}

// proveBoth swaps proofs of the secret, then waits for the athlete to confirm on the phone.
func proveBoth(conn *Connection, settings Settings, secret []byte, fingerprint, phone string) error {
	mine := Proof(secret, RoleBrowser, fingerprint, phone)
	reply, err := conn.AskUnversioned("pair.prove", map[string]any{
		"proof": EncodeSecret(mine),
		"name":  settings.Name,
	}, settings.Wait)
	if err != nil {
		return err
	}
	var proved struct {
		PhoneProof string `json:"phoneProof"`
	}
	if err := json.Unmarshal(reply.Result, &proved); err != nil {
		return fmt.Errorf("the phone sent what could not be read: %w", err)
	}
	given, err := DecodeSecret(proved.PhoneProof)
	theirs := Proof(secret, RolePhone, fingerprint, phone)
	if err != nil || !ProofsMatch(theirs, given) {
		return errors.New("the phone could not prove the secret")
	}
	return awaitConfirmation(conn, settings.Wait)
}

// awaitConfirmation polls the phone until the athlete accepts, declines or the wait ends.
func awaitConfirmation(conn *Connection, wait time.Duration) error {
	deadline := time.Now().Add(PairingTTL * time.Second)
	for {
		reply, err := conn.AskUnversioned("pair.status", nil, wait)
		if err != nil {
			return err
		}
		var status string
		if err := json.Unmarshal(reply.Result, &status); err != nil {
			return fmt.Errorf("the phone sent what could not be read: %w", err)
		}
		switch status {
		case "confirmed":
			return nil
		case "declined", "refused":
			return errors.New(FarewellDeclined.Advice())
		}
		if time.Now().After(deadline) {
			return ErrTimedOut
		}
		time.Sleep(pollEvery)
	}
}

// Reconnect links to the phone paired earlier, with no QR, in the room the pairing secret derives.
func Reconnect(exchange Exchange, settings Settings, saved Saved) (*Connection, Hello, error) {
	identity, err := IdentityFromPEM(saved.Certificate)
	if err != nil {
		return nil, Hello{}, err
	}
	secret, err := DecodeSecret(saved.Secret)
	if err != nil {
		return nil, Hello{}, err
	}
	fingerprint, err := identity.Fingerprint()
	if err != nil {
		return nil, Hello{}, err
	}
	conn, offer, err := Offer(identity)
	if err != nil {
		return nil, Hello{}, err
	}
	fail := func(err error) (*Connection, Hello, error) {
		conn.Close()
		return nil, Hello{}, err
	}
	answer, err := exchange(RoomFor(secret, fingerprint, saved.Phone), offer, reconnectWait)
	if err != nil {
		return fail(err)
	}
	if _, err := conn.AcceptAnswer(answer, saved.Phone); err != nil {
		return fail(err)
	}
	if err := conn.Open(channelWait); err != nil {
		return fail(err)
	}
	hello, err := conn.Hello(settings.Name, settings.Version, settings.Wait)
	if err != nil {
		return fail(err)
	}
	return conn, hello, nil
}

// Read is one answered read, named by its method.
type Read struct {
	Method string
	Answer
}

// ReadLibrary takes a first look at the library: the newest activities, this week against last, the fitness screen and the newest activity's record.
func ReadLibrary(conn *Connection, wall int64, wait time.Duration) ([]Read, error) {
	asks := []struct {
		method string
		params map[string]any
	}{
		{"feed.page", RecentFeedParams(wall, 30, 5)},
		{"feed.summary", SummaryParams(wall)},
		{"fitness.screen", FitnessScreenParams(wall)},
	}
	pending := make([]*Pending, len(asks))
	for i, ask := range asks {
		sent, err := conn.Send(ask.method, ask.params, true)
		if err != nil {
			return nil, err
		}
		pending[i] = sent
	}
	var reads []Read
	for i, sent := range pending {
		got, err := sent.Wait(wait)
		if err != nil {
			return nil, err
		}
		reads = append(reads, Read{asks[i].method, got})
	}
	page := struct {
		Cards []struct {
			ID json.RawMessage `json:"id"`
		} `json:"cards"`
	}{}
	if err := json.Unmarshal(reads[0].Result, &page); err != nil {
		return nil, fmt.Errorf("the phone sent what could not be read: %w", err)
	}
	if len(page.Cards) == 0 {
		return reads, nil
	}
	sent, err := conn.Send("activity.record", map[string]any{"id": page.Cards[0].ID}, true)
	if err != nil {
		return nil, err
	}
	got, err := sent.Wait(wait)
	if err != nil {
		return nil, err
	}
	return append(reads, Read{"activity.record", got}), nil
}
