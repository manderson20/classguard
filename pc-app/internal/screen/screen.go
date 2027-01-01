// Package screen draws what ClassGuard shows a student: the teacher's lock
// screen, short messages and the icon. It draws into a picture,
// so Windows and Linux show exactly the same thing and need no toolkit.
package screen

import (
	"bytes"
	_ "embed"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math"
	"strings"
	"sync"

	xdraw "golang.org/x/image/draw"
	"golang.org/x/image/font"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"
	"golang.org/x/image/vector"
)

var (
	//go:embed assets/logo.png
	logoPNG []byte
	//go:embed assets/Inter-Regular.otf
	regularOTF []byte
	//go:embed assets/Inter-SemiBold.otf
	semiboldOTF []byte
	//go:embed assets/Inter-Bold.otf
	boldOTF []byte

	regular  = sync.OnceValue(func() *opentype.Font { return parse(regularOTF) })
	semibold = sync.OnceValue(func() *opentype.Font { return parse(semiboldOTF) })
	bold     = sync.OnceValue(func() *opentype.Font { return parse(boldOTF) })
	logo     = sync.OnceValue(func() image.Image {
		img, err := png.Decode(bytes.NewReader(logoPNG))
		if err != nil {
			panic(err)
		}
		return img
	})
)

func parse(data []byte) *opentype.Font {
	f, err := opentype.Parse(data)
	if err != nil {
		panic(err)
	}
	return f
}

// The colors of the Mac app's lock screen.
var (
	background = color.RGBA{15, 26, 46, 255}
	blue       = color.RGBA{0, 88, 213, 255}
	white      = color.RGBA{255, 255, 255, 255}
	buttonFill = color.RGBA{75, 83, 99, 255}
	fieldFill  = color.RGBA{41, 50, 69, 255}
	fieldEdge  = color.RGBA{133, 140, 153, 255}
)

func gray(v float64) color.RGBA { b := uint8(v * 255); return color.RGBA{b, b, b, 255} }

// Lock is the teacher's lock screen. Its only button is Teacher Override.
type Lock struct {
	By      string
	Message string
	// The field for a code is open.
	Open  bool
	Typed int // how many characters are in it
	// What happened to the last code. Empty: how to type one.
	Note string
	// Draw keys too, on a tablet without a keyboard.
	Keys bool
}

// Part is something on the screen that can be clicked.
type Part struct {
	Name string // "button", "field", or "key " and the character
	Box  image.Rectangle
}

// Codes are made of these (backend/src/services/staffCodes.js).
var keyRows = []string{"1234567890", "abcdefghjk", "mnpqrstvwxyz"}

// Draw fills a whole display. Scale is 1 on an ordinary display and 2 on one
// with twice the pixels. Only the display with main has the button.
func (l Lock) Draw(size image.Point, scale float64, main bool) (*image.RGBA, []Part) {
	// Everything has to fit on a small display too.
	scale = min(scale, float64(size.Y)/560, float64(size.X)/660)
	return l.drawScaled(size, scale, main, 0)
}

func (l Lock) drawScaled(size image.Point, scale float64, main bool, shrink int) (*image.RGBA, []Part) {
	img := image.NewRGBA(image.Rectangle{Max: size})
	draw.Draw(img, img.Bounds(), image.NewUniform(background), image.Point{}, draw.Src)
	c := &canvas{img: img, scale: scale}
	wide := float64(size.X)/scale - 80

	title := "Your teacher has locked your screen"
	if l.By != "" {
		title = l.By + " has locked your screen"
	}
	message := l.Message
	if message == "" {
		message = "Please look up and give them your attention."
	}
	type line struct {
		height, gap float64
		draw        func(y float64)
	}
	var parts []Part
	var lines []line
	text := func(s string, f *opentype.Font, points float64, col color.Color, gap float64, most int) {
		for i, t := range c.wrap(s, f, points, min(wide, 900), most) {
			g := gap
			if i == 0 {
				g = points * 0.2
			}
			if len(lines) > 0 && i == 0 {
				g = gap
			} else if i > 0 {
				g = points * 0.25
			}
			lines = append(lines, line{points * 1.25, g, func(y float64) { c.center(t, f, points, col, y) }})
		}
	}
	lines = append(lines, line{112, 0, func(y float64) { c.logo(y, 112) }})
	text(title, bold(), 34, white, 24, 3)
	text(message, regular(), 24, gray(0.85), 24, 6)
	text("It unlocks by itself when your teacher is ready. Your work is still open.", regular(), 14, gray(0.7), 24, 2)
	if main {
		if l.Open {
			lines = append(lines, line{34, 24, func(y float64) {
				box := c.box(260, 34, y)
				c.round(box, 5, fieldEdge)
				c.round(box.Inset(max(1, int(scale))), 4, fieldFill)
				x, middle := float64(box.Min.X)/scale+10, y+17
				if l.Typed == 0 {
					c.textAt("Your override code", regular(), 15, gray(0.6), x+3, y+22.5)
				}
				for i := range l.Typed {
					c.circle(x+4+float64(min(i, 20))*11, middle, 3.5, white)
				}
				cursor := x + float64(min(l.Typed, 21))*11
				c.fill(image.Rect(c.px(cursor), c.px(y+8), c.px(cursor)+max(1, int(scale)), c.px(y+26)), white)
				parts = append(parts, Part{"field", box})
			}})
			note := l.Note
			if note == "" {
				note = "Type your override code, then press Enter."
			}
			text(note, regular(), 14, gray(0.85), 20, 2)
			if l.Keys {
				for _, row := range keyRows {
					lines = append(lines, line{44, 8, func(y float64) {
						keys := strings.Split(row, "")
						if row == keyRows[0] {
							keys = append(keys, "⌫")
						}
						x := (float64(size.X)/scale - float64(len(keys))*50 + 6) / 2
						for _, k := range keys {
							box := image.Rect(c.px(x), c.px(y), c.px(x+44), c.px(y+44))
							c.round(box, 6, buttonFill)
							label := strings.ToUpper(k)
							if k == "⌫" {
								label = "Del"
							}
							w := c.width(label, semibold(), 16)
							c.textAt(label, semibold(), 16, white, x+22-w/2, y+28)
							parts = append(parts, Part{"key " + k, box})
							x += 50
						}
					}})
				}
			}
		}
		lines = append(lines, line{32, 24, func(y float64) {
			label := "Teacher Override"
			box := c.box(c.width(label, semibold(), 15)+28, 32, y)
			c.round(box, 6, buttonFill)
			c.center(label, semibold(), 15, white, y+6.5)
			parts = append(parts, Part{"button", box})
		}})
	}

	total := 0.0
	for _, l := range lines {
		total += l.height + l.gap
	}
	// A long message: everything a bit smaller, so that the button still fits.
	if most := float64(size.Y) - 16; total*scale > most && shrink < 6 {
		return l.drawScaled(size, scale*max(0.7, most/total/scale), main, shrink+1)
	}
	y := max(8, (float64(size.Y)/scale-total)/2)
	for _, l := range lines {
		y += l.gap
		l.draw(y)
		y += l.height
	}
	return img, parts
}

// Notice draws a short message, such as why an app was closed.
func Notice(text string, scale float64) *image.RGBA {
	c := &canvas{scale: scale}
	lines := c.wrap(text, semibold(), 15, 600, 4)
	w := 0.0
	for _, t := range lines {
		w = max(w, c.width(t, semibold(), 15))
	}
	c.img = image.NewRGBA(image.Rect(0, 0, c.px(w+84), c.px(float64(len(lines))*21+30)))
	c.round(c.img.Bounds(), 0, color.RGBA{38, 50, 77, 255})
	c.round(c.img.Bounds().Inset(max(1, int(scale))), 0, background)
	c.shield(16, float64(c.img.Bounds().Dy())/scale/2-16, 32)
	for i, t := range lines {
		c.textAt(t, semibold(), 15, white, 62, 15+float64(i)*21+15.5)
	}
	return c.img
}

// Icon is ClassGuard's shield, or an eye while a teacher looks at this screen.
func Icon(size int, watched bool) *image.RGBA {
	c := &canvas{img: image.NewRGBA(image.Rect(0, 0, size, size)), scale: float64(size) / 32}
	if !watched {
		c.shield(0, 0, 32)
		return c.img
	}
	c.round(c.img.Bounds(), 6.4, blue)
	c.path(c.img.Bounds(), white, func(z *vector.Rasterizer) {
		k := float32(size) / 32
		z.MoveTo(3*k, 16*k)
		z.QuadTo(16*k, 1*k, 29*k, 16*k)
		z.QuadTo(16*k, 31*k, 3*k, 16*k)
	})
	c.circle(16, 16, 5, blue)
	return c.img
}

// canvas draws in points, which are pixels times the scale of the display.
type canvas struct {
	img   *image.RGBA
	scale float64
}

func (c *canvas) px(points float64) int { return int(math.Round(points * c.scale)) }

func (c *canvas) fill(r image.Rectangle, col color.Color) {
	draw.Draw(c.img, r, image.NewUniform(col), image.Point{}, draw.Src)
}

func (c *canvas) box(w, h, y float64) image.Rectangle {
	x := (float64(c.img.Bounds().Dx())/c.scale - w) / 2
	return image.Rect(c.px(x), c.px(y), c.px(x+w), c.px(y+h))
}

func (c *canvas) round(r image.Rectangle, radius float64, col color.Color) {
	c.path(r, col, func(z *vector.Rasterizer) {
		w, h, a := float32(r.Dx()), float32(r.Dy()), float32(radius*c.scale)
		const k = 0.5523
		z.MoveTo(a, 0)
		z.LineTo(w-a, 0)
		z.CubeTo(w-a+a*k, 0, w, a-a*k, w, a)
		z.LineTo(w, h-a)
		z.CubeTo(w, h-a+a*k, w-a+a*k, h, w-a, h)
		z.LineTo(a, h)
		z.CubeTo(a-a*k, h, 0, h-a+a*k, 0, h-a)
		z.LineTo(0, a)
		z.CubeTo(0, a-a*k, a-a*k, 0, a, 0)
	})
}

func (c *canvas) circle(x, y, radius float64, col color.Color) {
	c.round(image.Rect(c.px(x-radius), c.px(y-radius), c.px(x+radius), c.px(y+radius)), float64(c.px(x+radius)-c.px(x-radius))/2/c.scale, col)
}

func (c *canvas) path(r image.Rectangle, col color.Color, add func(*vector.Rasterizer)) {
	if r.Empty() || !r.In(c.img.Bounds()) {
		return
	}
	z := vector.NewRasterizer(r.Dx(), r.Dy())
	add(z)
	z.ClosePath()
	z.Draw(c.img, r, image.NewUniform(col), image.Point{})
}

// Where things are in the logo's picture: x, y, and the other corner.
type part [4]int

var (
	logoPart   = part{104, 54, 1153, 304}
	shieldPart = part{104, 54, 325, 304}
)

func (p part) rect() image.Rectangle { return image.Rect(p[0], p[1], p[2], p[3]) }
func (p part) ratio() float64        { return float64(p[2]-p[0]) / float64(p[3]-p[1]) }

var (
	scaled   = map[image.Point]*image.RGBA{}
	scaledMu sync.Mutex
)

func (c *canvas) logo(y, height float64) {
	w := height * 0.62 * logoPart.ratio()
	c.round(c.box(w+78, height, y), 12, white)
	c.scaledLogo(c.box(w, height*0.62, y+height*0.19), logoPart.rect())
}

func (c *canvas) shield(x, y, size float64) {
	c.round(image.Rect(c.px(x), c.px(y), c.px(x+size), c.px(y+size)), size*0.2, white)
	h := size * 0.8
	w := h * shieldPart.ratio()
	at := image.Rect(c.px(x+(size-w)/2), c.px(y+size*0.1), c.px(x+(size+w)/2), c.px(y+size*0.9))
	xdraw.CatmullRom.Scale(c.img, at, logo(), shieldPart.rect(), draw.Over, nil)
}

// Scaling takes a while, and the screen is drawn again for every key.
func (c *canvas) scaledLogo(at, from image.Rectangle) {
	scaledMu.Lock()
	defer scaledMu.Unlock()
	img := scaled[at.Size()]
	if img == nil {
		img = image.NewRGBA(image.Rectangle{Max: at.Size()})
		xdraw.CatmullRom.Scale(img, img.Bounds(), logo(), from, draw.Src, nil)
		scaled[at.Size()] = img
	}
	draw.Draw(c.img, at, img, image.Point{}, draw.Over)
}

type faceKey struct {
	font *opentype.Font
	size int
}

var (
	faces   = map[faceKey]font.Face{}
	facesMu sync.Mutex
)

func (c *canvas) face(f *opentype.Font, points float64) font.Face {
	key := faceKey{f, int(points * c.scale * 64)}
	if faces[key] == nil {
		face, err := opentype.NewFace(f, &opentype.FaceOptions{Size: points * c.scale, DPI: 72})
		if err != nil {
			panic(err)
		}
		faces[key] = face
	}
	return faces[key]
}

func (c *canvas) width(s string, f *opentype.Font, points float64) float64 {
	facesMu.Lock()
	defer facesMu.Unlock()
	return float64(font.MeasureString(c.face(f, points), s)) / 64 / c.scale
}

// textAt takes the left end of the line the letters stand on.
func (c *canvas) textAt(s string, f *opentype.Font, points float64, col color.Color, x, baseline float64) {
	facesMu.Lock()
	defer facesMu.Unlock()
	d := font.Drawer{Dst: c.img, Src: image.NewUniform(col), Face: c.face(f, points),
		Dot: fixed.Point26_6{X: fixed.Int26_6(x * c.scale * 64), Y: fixed.Int26_6(baseline * c.scale * 64)}}
	d.DrawString(s)
}

func (c *canvas) center(s string, f *opentype.Font, points float64, col color.Color, top float64) {
	x := (float64(c.img.Bounds().Dx())/c.scale - c.width(s, f, points)) / 2
	c.textAt(s, f, points, col, x, top+points*0.97)
}

// wrap breaks a text into lines. A word that is too long is cut, and so is what
// doesn't fit in the most lines there may be.
func (c *canvas) wrap(s string, f *opentype.Font, points, wide float64, most int) []string {
	var lines []string
	line := ""
	for _, word := range strings.Fields(s) {
		for next := line + " " + word; ; next = word {
			next = strings.TrimSpace(next)
			if c.width(next, f, points) <= wide {
				line = next
				break
			}
			if line != "" {
				lines = append(lines, line)
				line = ""
				continue
			}
			r := []rune(word)
			n := len(r)
			for n > 1 && c.width(string(r[:n]), f, points) > wide {
				n--
			}
			lines = append(lines, string(r[:n]))
			if word = string(r[n:]); word == "" {
				break
			}
		}
	}
	if line != "" {
		lines = append(lines, line)
	}
	if len(lines) > most {
		lines = lines[:most]
		lines[most-1] += "…"
	}
	return lines
}
