// Package relay carries the setup messages between a client and the phone over the relay's WebSocket.
package relay

import (
	"encoding/json"
	"errors"
	"net"
	"time"

	"github.com/gorilla/websocket"

	"veloq-link-go/link"
)

// Address is the relay a room is a WebSocket path under.
const Address = "wss://auth.veloq.fit/link/"

// Server is a relay reached at Base, with a room id appended.
type Server struct {
	Base string
}

// Exchange sends offer to the phone waiting in room and returns its answer. It returns link.ErrTimedOut when no phone joins within wait.
func (s Server) Exchange(room, offer string, wait time.Duration) (string, error) {
	conn, _, err := websocket.DefaultDialer.Dial(s.Base+room, nil)
	if err != nil {
		return "", err
	}
	defer conn.Close()
	if err := conn.SetReadDeadline(time.Now().Add(wait)); err != nil {
		return "", err
	}

	offered := false
	for {
		_, data, err := conn.ReadMessage()
		if isTimeout(err) {
			return "", link.ErrTimedOut
		}
		if err != nil {
			return "", err
		}
		var message struct {
			Type string `json:"type"`
		}
		if json.Unmarshal(data, &message) != nil {
			continue
		}
		switch {
		case message.Type == "peer" && !offered:
			if err := conn.WriteMessage(websocket.TextMessage, []byte(offer)); err != nil {
				return "", err
			}
			offered = true
		case message.Type == "answer":
			return string(data), nil
		case message.Type == "bye":
			return "", link.ErrLost
		}
	}
}

func isTimeout(err error) bool {
	var netErr net.Error
	return errors.As(err, &netErr) && netErr.Timeout()
}
