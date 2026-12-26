package main

import "slices"

// A shared design is a complete, portable preset. Personal chatStyle settings
// can also contain partial overrides, room IDs and private preferences.
func validateDesign(a D) {
	for _, key := range []string{"file", "options", "anonymous", "multiple", "canChange", "expiresAt", "sticker", "rain"} {
		_, conflict := a[key]
		need(!conflict, 400, "Оформление отправляется отдельным сообщением")
	}
	style, ok := a["design"].(map[string]any)
	effects, hasMotion := style["motionFX"]
	need(ok && ((!hasMotion && len(style) == 10) || (hasMotion && len(style) == 11)), 400, "Нужен полный набор параметров оформления")
	if hasMotion {
		m, ok := effects.(map[string]any)
		speed, _ := m["speed"].(float64)
		amount, _ := m["amount"].(float64)
		_, flag := m["interact"].(bool)
		kind, _ := m["kind"].(string)
		need(ok && len(m) == 4 && flag && slices.Contains([]string{"fireflies", "aurora", "silk", "dust", "relief", "wind", "none"}, kind) &&
			speed >= 1 && speed <= 3 && speed == float64(int(speed)) &&
			amount >= 1 && amount <= 10 && amount == float64(int(amount)), 400, "Проверьте параметры движения")
	}
	choice := func(key string, allowed ...string) bool {
		value, ok := style[key].(string)
		return ok && slices.Contains(allowed, value)
	}
	integer := func(key string, low, high int) bool {
		value, ok := style[key].(float64)
		return ok && value >= float64(low) && value <= float64(high) && value == float64(int(value))
	}
	_, hasTime := style["time"].(bool)
	need(hasTime &&
		choice("background", "default", "graphite", "ocean", "forest", "plum", "sumi", "chrome", "dune", "grove") &&
		choice("bubbles", "neutral", "tint", "solid") &&
		integer("corners", 6, 22) &&
		choice("density", "tight", "normal", "wide") &&
		choice("pattern", "none", "dots", "grid", "waves", "orbits") &&
		integer("intensity", 1, 25) &&
		choice("ink", "#1ed760", "#83b9a5", "#51b4ff", "#b675ff", "#ff727c", "#ff983c", "#ff64ac") &&
		choice("shape", "round", "tail", "outline") &&
		choice("font", "system", "round", "mono"), 400, "Проверьте параметры оформления чата")
}
