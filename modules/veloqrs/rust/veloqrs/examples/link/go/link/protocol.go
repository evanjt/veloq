package link

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
)

// ProtocolVersion is the newest request and frame shape this client speaks.
const ProtocolVersion = 4

// MinProtocolVersion is the oldest version this client still speaks.
const MinProtocolVersion = 2

const (
	busyError    = "busy"
	versionError = "version"
)

// Farewell is the reason the phone ends a connection, as its farewell event names it.
type Farewell string

const (
	FarewellBackground   Farewell = "background"
	FarewellSwitchedOff  Farewell = "switchedOff"
	FarewellRemoved      Farewell = "removed"
	FarewellDisconnected Farewell = "disconnected"
	FarewellDeclined     Farewell = "declined"
)

// Advice tells the person at the keyboard what to do about a farewell.
func (f Farewell) Advice() string {
	switch f {
	case FarewellBackground:
		return "Veloq left the front of the phone: open Veloq and try again."
	case FarewellSwitchedOff:
		return "The link is switched off in Veloq: switch it on and try again."
	case FarewellRemoved:
		return "This device was removed in Veloq: pair it again."
	case FarewellDisconnected:
		return "The connection was ended on the phone: open Veloq and try again."
	case FarewellDeclined:
		return "The pairing was declined on the phone."
	}
	return ErrLost.Error()
}

// ErrLost is a connection that ended without a reason the client knows.
var ErrLost = errors.New("the connection was lost: open Veloq on the phone")

// ErrTimedOut is a wait that ended before the phone answered.
var ErrTimedOut = errors.New("the phone did not answer in time: open Veloq on it")

// Refused is a phone that speaks no version this client speaks.
type Refused struct {
	Min, Max uint32
}

func (r Refused) Error() string {
	return fmt.Sprintf("the phone speaks versions %d to %d of the link, this client does not: update Veloq or this client", r.Min, r.Max)
}

// RemoteError is an ask the phone answered with an error.
type RemoteError string

func (e RemoteError) Error() string {
	if string(e) == busyError {
		return "the phone has too many reads in flight: ask again"
	}
	return fmt.Sprintf("the phone refused the read: %s", string(e))
}

// request is one ask as the text sent on the channel. An unversioned ask leaves protocol out, and an ask
// that holds no result leaves have out.
type request struct {
	ID       uint32 `json:"id"`
	Method   string `json:"method"`
	Params   any    `json:"params"`
	Protocol uint32 `json:"protocol,omitempty"`
	Have     string `json:"have,omitempty"`
}

// wireMessage is one reply or event: a reply carries an id and a result, an error or same, an event carries an event name.
type wireMessage struct {
	ID          uint32          `json:"id"`
	Result      json.RawMessage `json:"result"`
	Same        bool            `json:"same"`
	Error       string          `json:"error"`
	Event       string          `json:"event"`
	Reason      string          `json:"reason"`
	MinProtocol uint32          `json:"minProtocol"`
	MaxProtocol uint32          `json:"maxProtocol"`
}

// resultDigest is the `have` of a read: the lower-case hex SHA-256 of the UTF-8 text of its result, as the reply carried it.
func resultDigest(result string) string {
	digest := sha256.Sum256([]byte(result))
	return hex.EncodeToString(digest[:])
}

// helloParams is what a computer client sends first, naming the range it speaks.
func helloParams(tool, toolVersion string) map[string]any {
	return map[string]any{
		"protocol":    ProtocolVersion,
		"minProtocol": MinProtocolVersion,
		"page":        tool,
		"client": map[string]any{
			"kind":        "tool",
			"userAgent":   nil,
			"tool":        tool,
			"toolVersion": toolVersion,
		},
	}
}
