package screen

import (
	"image"
	"strings"
	"testing"
)

func TestEverythingFits(t *testing.T) {
	long := strings.Repeat("Please close your laptop and look at the board ", 8) + strings.Repeat("x", 300)
	for _, size := range []image.Point{{1024, 600}, {1024, 768}, {1366, 768}, {1920, 1080}, {3840, 2160}, {1080, 1920}} {
		for _, scale := range []float64{1, 1.5, 2, 3} {
			for _, l := range []Lock{{}, {By: "Terry Teacher", Open: true, Keys: true, Typed: 9}, {By: strings.Repeat("Name ", 10), Message: long, Open: true}} {
				img, parts := l.Draw(size, scale, true)
				names := ""
				for _, p := range parts {
					names += p.Name + ","
					if !p.Box.In(img.Bounds()) {
						t.Errorf("%v at %v: %s is off the screen: %v", size, scale, p.Name, p.Box)
					}
				}
				if !strings.Contains(names, "button,") || strings.Contains(names, "field,") != l.Open || strings.Contains(names, "key z,") != l.Keys {
					t.Errorf("%v: %s", size, names)
				}
			}
		}
	}
	if _, parts := (Lock{Open: true}).Draw(image.Pt(1920, 1080), 1, false); len(parts) != 0 {
		t.Error("the second display has buttons")
	}
}

func TestCutsAWordThatIsTooLong(t *testing.T) {
	c := &canvas{scale: 1}
	lines := c.wrap("short "+strings.Repeat("w", 400), regular(), 15, 300, 50)
	if len(lines) < 3 || strings.Join(lines[1:], "") != strings.Repeat("w", 400) {
		t.Fatal(lines)
	}
}
