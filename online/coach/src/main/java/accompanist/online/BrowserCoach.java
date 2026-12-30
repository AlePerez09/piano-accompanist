package accompanist.online;

import accompanist.practice.Coach;
import accompanist.practice.Coach.Bar;
import accompanist.practice.Coach.Review;
import accompanist.practice.PlayerPart;
import accompanist.practice.Press;
import accompanist.practice.Press.Movement;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Collectors;
import org.teavm.jso.JSExport;

/** Lets the online page call the same coach that the service uses. */
public final class BrowserCoach {
    private static final int VALUES_PER_PRESS = 4;

    private BrowserCoach() {}

    /**
     * <p>Sessions arrive end to end because TeaVM 0.17.1 cannot compile a double[][] parameter.
     *
     * @param presses time, pitch, position and movement number of each key press, latest session first
     * @param counts  how many key presses each session has
     * @return JSON with a review of each session, the bars to focus on, and totals for every bar
     */
    @JSExport
    public static String reviewSessions(double[] beats, int[] pitches, double beatsPerBar, double[] presses, int[] counts) {
        var notes = new ArrayList<PlayerPart.Note>();
        for (int i = 0; i < beats.length; i++) {
            notes.add(new PlayerPart.Note(beats[i], pitches[i]));
        }
        var part = PlayerPart.of(notes, beatsPerBar);
        var reviews = new ArrayList<Review>();
        int from = 0;
        for (int count : counts) {
            int to = from + count * VALUES_PER_PRESS;
            reviews.add(Coach.review(part, presses(Arrays.copyOfRange(presses, from, to))));
            from = to;
        }
        return "{\"reviews\":[" + reviews.stream().map(BrowserCoach::json).collect(Collectors.joining(","))
                + "],\"focus\":" + json(Coach.focus(reviews)) + ",\"bars\":" + json(Coach.bars(reviews)) + "}";
    }

    private static List<Press> presses(double[] values) {
        var presses = new ArrayList<Press>();
        for (int i = 0; i < values.length; i += VALUES_PER_PRESS) {
            presses.add(new Press(values[i], (int) values[i + 1], (int) values[i + 2],
                    Movement.values()[(int) values[i + 3]]));
        }
        return presses;
    }

    // Every value is a finite number, so nothing needs escaping.
    private static String json(Review r) {
        return "{\"right\":" + r.right() + ",\"wrong\":" + r.wrong() + ",\"missed\":" + r.missed()
                + ",\"extra\":" + r.extra() + ",\"accuracy\":" + r.accuracy() + ",\"drift\":" + r.drift()
                + ",\"firstBar\":" + r.firstBar() + ",\"lastBar\":" + r.lastBar() + "}";
    }

    private static String json(List<Bar> bars) {
        return "[" + bars.stream().map(BrowserCoach::json).collect(Collectors.joining(",")) + "]";
    }

    private static String json(Bar b) {
        return "{\"bar\":" + b.bar() + ",\"right\":" + b.right() + ",\"mistakes\":" + b.mistakes()
                + ",\"drift\":" + b.drift() + "}";
    }
}
