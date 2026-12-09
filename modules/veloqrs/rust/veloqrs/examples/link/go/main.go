// Command veloq-link-go pairs this computer with the phone once, then reads the library over the link.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"net/netip"
	"os"
	"path/filepath"
	"time"

	"veloq-link-go/link"
	"veloq-link-go/qr"
	"veloq-link-go/relay"
)

const (
	tool       = "veloq-link-go"
	version    = "0.5.0"
	readWait   = 30 * time.Second
	stateName  = "veloq-link-go.json"
	stateEnv   = "VELOQ_LINK_STATE"
	vectorsRel = "../vectors.json"
)

func main() {
	selfCheck := flag.Bool("self-check", false, "recompute the vectors file's derivations and frames, then exit")
	vectors := flag.String("vectors", vectorsRel, "the vectors file --self-check reads")
	state := flag.String("state", "", "where the pairing is kept, default "+stateEnv+" or the config directory")
	flag.Parse()

	if *selfCheck {
		if err := link.SelfCheck(*vectors); err != nil {
			fail(err)
		}
		fmt.Println("The derivations and frames agree with", *vectors)
		return
	}
	path, err := statePath(*state)
	if err != nil {
		fail(err)
	}
	if err := run(path); err != nil {
		fail(err)
	}
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}

// statePath is the flag, else $VELOQ_LINK_STATE, else the config directory.
func statePath(flagged string) (string, error) {
	if flagged != "" {
		return flagged, nil
	}
	if fromEnv := os.Getenv(stateEnv); fromEnv != "" {
		return fromEnv, nil
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, stateName), nil
}

func run(path string) error {
	host, _ := os.Hostname()
	settings := link.Settings{Name: tool + " on " + host, Version: version, Wait: 20 * time.Second}
	endpoints, err := link.EndpointsFromEnvironment(os.Getenv)
	if err != nil {
		return err
	}
	settings.Endpoints = endpoints
	server := relay.Server{Base: endpoints.RelayBase()}
	if given := os.Getenv("VELOQ_LINK_PHONE"); given != "" {
		address, err := netip.ParseAddrPort(given)
		if err != nil {
			return fmt.Errorf("VELOQ_LINK_PHONE is not an address and port: %s", given)
		}
		settings.PhoneAddress = address
	}
	settings.DirectOnly = os.Getenv("VELOQ_LINK_DIRECT_ONLY") == "1"

	saved, err := link.Load(path)
	if err != nil {
		return err
	}
	var conn *link.Connection
	var hello link.Hello
	if saved == nil {
		fresh, paired, greeting, err := link.Pair(server.Exchange, settings, time.Now(), drawInvitation)
		if err != nil {
			return err
		}
		if err := fresh.Save(path); err != nil {
			return err
		}
		fmt.Fprintf(os.Stderr, "Paired. The pairing is kept in %s.\n", path)
		conn, hello = paired, greeting
	} else {
		conn, hello, err = link.Reconnect(server.Exchange, settings, *saved)
		if err != nil {
			return err
		}
	}
	defer conn.Close()
	if saved != nil && saved.WithHello(hello) {
		if err := saved.Save(path); err != nil {
			return err
		}
	}
	fmt.Fprintf(os.Stderr, "Connected to %s (Veloq %s).\n", hello.Device, hello.App)

	reads, err := link.ReadLibrary(conn, link.WallSeconds(time.Now()), readWait)
	if err != nil {
		return err
	}
	return printReads(reads)
}

func drawInvitation(text string) {
	code, err := qr.Render(text)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return
	}
	fmt.Fprintln(os.Stderr, "Scan this in Veloq, Linked devices, within two minutes:")
	fmt.Fprintln(os.Stderr, code)
}

// printReads writes each read's time and size to stderr, and the results as JSON to stdout.
func printReads(reads []link.Read) error {
	results := map[string]json.RawMessage{}
	for _, read := range reads {
		fmt.Fprintf(os.Stderr, "%-16s %7d bytes in %d frame(s), %v\n", read.Method, read.Wire, read.Frames, read.Took.Round(time.Millisecond))
		results[read.Method] = read.Result
	}
	text, err := json.MarshalIndent(results, "", "  ")
	if err != nil {
		return err
	}
	fmt.Println(string(text))
	return nil
}
