package link

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"
)

const holdResult = `{"cards": [{"id": "i1", "name": "Morning loop é"}],  "matchedCount": 1}`

// askedBy is what the fixture phone reads from each ask it is sent.
type askedBy struct {
	ID       uint32 `json:"id"`
	Method   string `json:"method"`
	Have     string `json:"have"`
	Protocol uint32 `json:"protocol"`
}

// holdingPhone answers each read from results, as text, and answers same when the ask's have names that result's digest.
type holdingPhone struct {
	results    map[string]string
	sameAlways bool
	asked      []askedBy
}

// connection is a connection whose sends the phone answers at once, through the reply path a received message takes.
func (p *holdingPhone) connection() *Connection {
	c := &Connection{
		protocol: ProtocolVersion,
		waiting:  map[uint32]chan outcome{},
		holds:    map[string]held{},
		opened:   make(chan struct{}),
		lost:     make(chan struct{}),
	}
	c.sendText = func(text string) error {
		var ask askedBy
		if err := json.Unmarshal([]byte(text), &ask); err != nil {
			return err
		}
		p.asked = append(p.asked, ask)
		body := p.results[ask.Method]
		digest := sha256.Sum256([]byte(body))
		reply := fmt.Sprintf(`{"id": %d, "ok": true, "result": %s}`, ask.ID, body)
		if p.sameAlways || ask.Have == hex.EncodeToString(digest[:]) {
			reply = fmt.Sprintf(`{"id": %d, "same": true}`, ask.ID)
		}
		c.read(reply, 0, false, 1, len(reply))
		return nil
	}
	return c
}

func TestAReadAskedAgainSendsTheDigestOfItsResultAndTakesSame(t *testing.T) {
	phone := &holdingPhone{results: map[string]string{"feed.summary": holdResult}}
	c := phone.connection()
	first, err := c.Read("feed.summary", map[string]any{"nowWallSeconds": 5}, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	second, err := c.Read("feed.summary", map[string]any{"nowWallSeconds": 5}, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if string(first.Result) != holdResult || string(second.Result) != holdResult {
		t.Fatalf("got %s then %s, want the result as sent", first.Result, second.Result)
	}
	if phone.asked[0].Have != "" {
		t.Errorf("the first read carried a have: %q", phone.asked[0].Have)
	}
	digest := sha256.Sum256([]byte(holdResult))
	if phone.asked[1].Have != hex.EncodeToString(digest[:]) {
		t.Errorf("the second read carried %q, want the digest of the result as sent", phone.asked[1].Have)
	}
	if phone.asked[1].Protocol != 4 {
		t.Errorf("the read was sent at protocol %d, want 4", phone.asked[1].Protocol)
	}
}

func TestAReadWithOtherArgumentsIsNotAnsweredFromTheHold(t *testing.T) {
	phone := &holdingPhone{results: map[string]string{"feed.summary": holdResult}}
	c := phone.connection()
	if _, err := c.Read("feed.summary", map[string]any{"nowWallSeconds": 5}, time.Second); err != nil {
		t.Fatal(err)
	}
	answer, err := c.Read("feed.summary", map[string]any{"nowWallSeconds": 6}, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if string(answer.Result) != holdResult || phone.asked[1].Have != "" {
		t.Fatalf("got %s with have %q, want the whole result with no have", answer.Result, phone.asked[1].Have)
	}
}

func TestSameWithNothingHeldIsRefused(t *testing.T) {
	phone := &holdingPhone{results: map[string]string{"feed.summary": holdResult}, sameAlways: true}
	_, err := phone.connection().Read("feed.summary", map[string]any{"nowWallSeconds": 5}, time.Second)
	if err == nil || !strings.Contains(err.Error(), "nothing held") {
		t.Fatalf("got %v, want a refusal that nothing was held", err)
	}
}

func TestTheDigestRuleIsTheEnginesVector(t *testing.T) {
	data, err := os.ReadFile("../../vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vectors struct {
		Inputs struct {
			ResultText string `json:"resultText"`
		} `json:"inputs"`
		Outputs struct {
			ResultDigest string `json:"resultDigest"`
		} `json:"outputs"`
	}
	if err := json.Unmarshal(data, &vectors); err != nil {
		t.Fatal(err)
	}
	if got := resultDigest(vectors.Inputs.ResultText); got != vectors.Outputs.ResultDigest {
		t.Fatalf("got %s, want the engine's %s", got, vectors.Outputs.ResultDigest)
	}
}
