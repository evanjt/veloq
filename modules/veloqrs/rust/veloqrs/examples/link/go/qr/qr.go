// Package qr draws an invitation as a QR code in the terminal.
package qr

import (
	"strings"

	"github.com/skip2/go-qrcode"
)

// Render draws text as block characters, two QR rows to a line, on a white background so the dark modules stay dark in any terminal.
func Render(text string) (string, error) {
	code, err := qrcode.New(text, qrcode.Medium)
	if err != nil {
		return "", err
	}
	var out strings.Builder
	for _, line := range strings.Split(strings.TrimRight(code.ToSmallString(false), "\n"), "\n") {
		out.WriteString("\x1b[47;30m" + line + "\x1b[0m\n")
	}
	return out.String(), nil
}
