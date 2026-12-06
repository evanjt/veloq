package link

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"io"
	"unicode/utf8"
)

// FrameHeaderBytes is the size of the header every reply frame starts with.
const FrameHeaderBytes = 10

const (
	frameVersion = 1
	frameGzip    = 1
	frameLast    = 2
	frameRaw     = 4
)

// MaxReplyBytes bounds a reply once gunzipped, so a peer cannot make the client allocate without limit.
const MaxReplyBytes = 256 << 20

var (
	ErrMalformedFrame  = errors.New("a frame is shorter than its header or of another layout")
	ErrOutOfOrderFrame = errors.New("a frame arrived out of its place in the reply")
	ErrUnreadableReply = errors.New("a reply is over the size limit or its gzip is bad")
	ErrRawReply        = errors.New("a file range arrived, which this client does not ask for")
)

// Reply is a whole reply once its last frame has arrived.
type Reply struct {
	ID     uint32
	Text   string
	Frames int
	Wire   int
}

type partialReply struct {
	flags  byte
	next   uint32
	frames int
	wire   int
	bytes  []byte
}

// Reassembler joins the frames of replies in flight, which may interleave, into whole replies.
type Reassembler struct {
	partial map[uint32]*partialReply
}

// Push takes one binary message. It returns the reply when the message is its last frame, and nil while frames are still due.
func (r *Reassembler) Push(message []byte) (*Reply, error) {
	if len(message) < FrameHeaderBytes || message[0] != frameVersion {
		return nil, ErrMalformedFrame
	}
	if r.partial == nil {
		r.partial = map[uint32]*partialReply{}
	}
	flags := message[1]
	id := binary.BigEndian.Uint32(message[2:6])
	seq := binary.BigEndian.Uint32(message[6:10])
	held, found := r.partial[id]
	if !found {
		held = &partialReply{}
		r.partial[id] = held
	}
	if seq != held.next {
		delete(r.partial, id)
		return nil, ErrOutOfOrderFrame
	}
	held.next++
	held.frames++
	held.wire += len(message)
	held.flags |= flags & (frameGzip | frameRaw)
	held.bytes = append(held.bytes, message[FrameHeaderBytes:]...)
	if len(held.bytes) > MaxReplyBytes {
		delete(r.partial, id)
		return nil, ErrUnreadableReply
	}
	if flags&frameLast == 0 {
		return nil, nil
	}
	delete(r.partial, id)
	if held.flags&frameRaw != 0 {
		return nil, ErrRawReply
	}
	text, err := readText(held.bytes, held.flags&frameGzip != 0)
	if err != nil {
		return nil, err
	}
	return &Reply{ID: id, Text: text, Frames: held.frames, Wire: held.wire}, nil
}

// readText returns the reply text, gunzipped first when the frames say it was gzipped.
func readText(body []byte, gzipped bool) (string, error) {
	if gzipped {
		reader, err := gzip.NewReader(bytes.NewReader(body))
		if err != nil {
			return "", ErrUnreadableReply
		}
		body, err = io.ReadAll(io.LimitReader(reader, MaxReplyBytes+1))
		if err != nil || len(body) > MaxReplyBytes {
			return "", ErrUnreadableReply
		}
	}
	if !utf8.Valid(body) {
		return "", ErrUnreadableReply
	}
	return string(body), nil
}
