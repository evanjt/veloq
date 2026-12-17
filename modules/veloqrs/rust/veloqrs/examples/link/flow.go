// Pair with Veloq, list recent activities, read one, export it and reconnect,
// by running the veloq command and reading its JSON. The first run prints a QR
// code to scan in Veloq, Linked devices. It asks for the read right only.
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
)

type card struct {
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	SportType      *string `json:"sportType"`
	StartDateLocal string  `json:"startDateLocal"`
}

func get(method string, params, answer any) {
	text, err := json.Marshal(params)
	if err != nil {
		log.Fatal(err)
	}
	command := exec.Command("veloq", "get", method, string(text), "--json")
	command.Stderr = os.Stderr
	out, err := command.Output()
	if err != nil {
		log.Fatal(err)
	}
	if err := json.Unmarshal(out, answer); err != nil {
		log.Fatal(err)
	}
}

func recent() []card {
	var page struct {
		Cards []card `json:"cards"`
	}
	get("feed.page", map[string]int{"limit": 5}, &page)
	for _, c := range page.Cards {
		sport := "-"
		if c.SportType != nil {
			sport = *c.SportType
		}
		fmt.Printf("%.10s  %s  %s\n", c.StartDateLocal, sport, c.Name)
	}
	return page.Cards
}

func main() {
	if os.Getenv("VELOQ_STATE") == "" {
		os.Setenv("VELOQ_STATE", "veloq-pairing.json")
	}
	if _, err := os.Stat(os.Getenv("VELOQ_STATE")); err != nil {
		pair := exec.Command("veloq", "pair", "--scope", "read", "--json")
		pair.Stdout, pair.Stderr = os.Stdout, os.Stderr
		if err := pair.Run(); err != nil {
			log.Fatal(err)
		}
	}

	cards := recent()
	if len(cards) == 0 {
		log.Fatal("the library is empty")
	}
	newest := map[string]string{"id": cards[0].ID}

	var read struct {
		Record struct {
			Name       string  `json:"name"`
			MovingTime float64 `json:"movingTime"`
		} `json:"record"`
	}
	get("activity.record", newest, &read)
	fmt.Printf("Read %s: moving %d s\n", read.Record.Name, int(read.Record.MovingTime))

	var exported struct {
		Outcome string `json:"outcome"`
		File    *struct {
			Filename string `json:"filename"`
			Content  string `json:"content"`
		} `json:"file"`
	}
	get("export.activityGpx", newest, &exported)
	if exported.File != nil {
		name := filepath.Base(exported.File.Filename)
		if err := os.WriteFile(name, []byte(exported.File.Content), 0o600); err != nil {
			log.Fatal(err)
		}
		fmt.Println("Exported", name)
	} else {
		fmt.Println("Not exported:", exported.Outcome)
	}

	fmt.Println("Reconnected with no new pairing:")
	recent()
}
