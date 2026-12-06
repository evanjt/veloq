package link

import "time"

const day = 86_400

// SpanDays are the spans fitness.screen is asked for, as the page asks them.
var SpanDays = []int{42, 90, 180, 365}

// WallSeconds is the instant as wall-clock seconds: the local date and time read as if they were UTC.
func WallSeconds(now time.Time) int64 {
	_, offset := now.Zone()
	return now.Unix() + int64(offset)
}

func dayOf(wall int64) string {
	return time.Unix(wall, 0).UTC().Format("2006-01-02")
}

func startOfDay(wall int64) int64 {
	return wall - floorMod(wall, day)
}

func endOfDay(wall int64) int64 {
	return startOfDay(wall) + day - 1
}

// startOfYear is the first second of January, back years before the year wall falls in.
func startOfYear(wall int64, back int) int64 {
	year := time.Unix(wall, 0).UTC().Year()
	return time.Date(year-back, time.January, 1, 0, 0, 0, 0, time.UTC).Unix()
}

func floorMod(value, modulus int64) int64 {
	return ((value % modulus) + modulus) % modulus
}

// SummaryParams is what feed.summary is asked: the instant its weeks run to.
func SummaryParams(wall int64) map[string]any {
	return map[string]any{"nowWallSeconds": float64(wall)}
}

// FitnessScreenParams is what fitness.screen is asked: a year of heatmap days ending today, and the monthly rows from the start of last year.
func FitnessScreenParams(wall int64) map[string]any {
	return map[string]any{
		"spanDays": SpanDays,
		"windows": map[string]any{
			"heatmapFirstDay": dayOf(wall - 364*day),
			"heatmapLastDay":  dayOf(wall),
			"months": map[string]any{
				"startTs": float64(startOfYear(wall, 1)),
				"endTs":   float64(endOfDay(wall)),
			},
			"nowWallSeconds": float64(wall),
		},
	}
}

// RecentFeedParams is what feed.page is asked for the activities of the last days, newest first, at most limit of them.
func RecentFeedParams(wall int64, days, limit int) map[string]any {
	first := wall - int64(max(days, 1)-1)*day
	return map[string]any{
		"limit":    limit,
		"oldestTs": float64(startOfDay(first)),
		"newestTs": float64(endOfDay(wall)),
	}
}
