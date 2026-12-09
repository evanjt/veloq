package link

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"os"
)

// vectorsFile is the part of examples/link/vectors.json the self-check reads.
type vectorsFile struct {
	Inputs struct {
		BrowserFingerprint string `json:"browserFingerprint"`
		CertificateHex     string `json:"certificateHex"`
		LongReply          string `json:"longReply"`
		PhoneFingerprint   string `json:"phoneFingerprint"`
		SecretHex          string `json:"secretHex"`
		ShortReply         string `json:"shortReply"`
	} `json:"inputs"`
	Outputs struct {
		BrowserProof string `json:"browserProof"`
		Direct       struct {
			Description string `json:"description"`
			Pwd         string `json:"pwd"`
			Ufrag       string `json:"ufrag"`
		} `json:"direct"`
		Fingerprint string   `json:"fingerprint"`
		LongFrames  []string `json:"longFrames"`
		PhoneProof  string   `json:"phoneProof"`
		Room        string   `json:"room"`
		ShortFrames []string `json:"shortFrames"`
	} `json:"outputs"`
}

// vectorsPhoneAddress is the address the vectors file's direct description names, in the documentation range.
const vectorsPhoneAddress = "192.0.2.10:29170"

// SelfCheck recomputes the derivations and frame reads in the vectors file at path, and fails on the first that differs.
func SelfCheck(path string) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	var vectors vectorsFile
	if err := json.Unmarshal(data, &vectors); err != nil {
		return fmt.Errorf("%s is not a vectors file: %w", path, err)
	}
	in, out := vectors.Inputs, vectors.Outputs

	certificate, err := hex.DecodeString(in.CertificateHex)
	if err != nil {
		return err
	}
	if got := FingerprintOf(certificate); got != out.Fingerprint {
		return mismatch("fingerprint", out.Fingerprint, got)
	}

	secret, err := hex.DecodeString(in.SecretHex)
	if err != nil {
		return err
	}
	if got := RoomFor(secret, in.BrowserFingerprint, in.PhoneFingerprint); got != out.Room {
		return mismatch("room", out.Room, got)
	}
	if err := sameProof(out.BrowserProof, Proof(secret, RoleBrowser, in.BrowserFingerprint, in.PhoneFingerprint)); err != nil {
		return fmt.Errorf("browser proof: %w", err)
	}
	if err := sameProof(out.PhoneProof, Proof(secret, RolePhone, in.BrowserFingerprint, in.PhoneFingerprint)); err != nil {
		return fmt.Errorf("phone proof: %w", err)
	}

	credentials := DirectCredentialsFor(secret, in.BrowserFingerprint, in.PhoneFingerprint)
	if credentials.Ufrag != out.Direct.Ufrag {
		return mismatch("direct ufrag", out.Direct.Ufrag, credentials.Ufrag)
	}
	if credentials.Pwd != out.Direct.Pwd {
		return mismatch("direct pwd", out.Direct.Pwd, credentials.Pwd)
	}
	description := DirectDescription(credentials, in.PhoneFingerprint, netip.MustParseAddrPort(vectorsPhoneAddress), "0")
	if description != out.Direct.Description {
		return mismatch("direct description", out.Direct.Description, description)
	}

	if err := readsBack(out.ShortFrames, in.ShortReply); err != nil {
		return fmt.Errorf("short reply: %w", err)
	}
	if err := readsBack(out.LongFrames, in.LongReply); err != nil {
		return fmt.Errorf("long reply: %w", err)
	}
	return nil
}

func mismatch(what, want, got string) error {
	return fmt.Errorf("the %s is %q, the vectors say %q", what, got, want)
}

func sameProof(wantHex string, got []byte) error {
	want, err := hex.DecodeString(wantHex)
	if err != nil {
		return err
	}
	if !ProofsMatch(want, got) {
		return fmt.Errorf("the proof is %x, the vectors say %s", got, wantHex)
	}
	return nil
}

// readsBack joins the hex frames of one reply and checks the text it reads back as is the reply the vectors name.
func readsBack(framesHex []string, want string) error {
	var reassembler Reassembler
	for _, frameHex := range framesHex {
		frame, err := hex.DecodeString(frameHex)
		if err != nil {
			return err
		}
		reply, err := reassembler.Push(frame)
		if err != nil {
			return err
		}
		if reply == nil {
			continue
		}
		if reply.Text != want {
			return errors.New("the frames read back as a different reply")
		}
		return nil
	}
	return errors.New("the frames end before the reply does")
}
