package accompanist.practice;

import accompanist.practice.Press.Movement;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.DoubleStream;

/** Turns key presses into feedback a player can act on. */
public final class Coach {
    private static final int BARS_TO_SUGGEST = 3;
    private static final int SESSIONS_FOR_FOCUS = 5;
    /** Timing changes smaller than this sound like expression, not a problem. */
    private static final double NOTICEABLE_DRIFT = 0.15;

    /**
     * @param drift typical distance from the player's own average tempo (0.1 = 10%)
     */
    public record Bar(int bar, int right, int mistakes, double drift) {
        double mistakeRate() {
            return (double) mistakes / (right + mistakes);
        }
    }

    public record Review(int right, int wrong, int missed, int extra, double accuracy, double drift, List<Bar> bars) {}

    private enum Kind { RIGHT, WRONG, MISSED, EXTRA }

    /** @param secondsPerBeat tempo implied by the gap before this note, or NaN if unknown */
    private record Event(int bar, Kind kind, double secondsPerBeat) {}

    private Coach() {}

    public static Review review(Melody melody, List<Press> presses) {
        var events = events(melody, presses);
        double tempo = median(events.stream().mapToDouble(Event::secondsPerBeat));

        var byBar = new TreeMap<Integer, List<Event>>();
        for (var event : events) {
            byBar.computeIfAbsent(event.bar(), b -> new ArrayList<>()).add(event);
        }
        var bars = byBar.entrySet().stream().map(e -> bar(e, tempo)).toList();

        int right = count(events, Kind.RIGHT);
        double accuracy = events.isEmpty() ? 0 : (double) right / events.size();
        return new Review(right, count(events, Kind.WRONG), count(events, Kind.MISSED),
                count(events, Kind.EXTRA), accuracy, drift(events, tempo), bars);
    }

    /** The bars most worth practising, judged on the first few of these reviews: put the latest first. */
    public static List<Bar> focus(List<Review> reviews) {
        var totals = new TreeMap<Integer, List<Bar>>();
        for (var review : reviews.stream().limit(SESSIONS_FOR_FOCUS).toList()) {
            for (var bar : review.bars()) {
                totals.computeIfAbsent(bar.bar(), b -> new ArrayList<>()).add(bar);
            }
        }
        return totals.entrySet().stream()
                .map(e -> new Bar(e.getKey(),
                        e.getValue().stream().mapToInt(Bar::right).sum(),
                        e.getValue().stream().mapToInt(Bar::mistakes).sum(),
                        e.getValue().stream().mapToDouble(Bar::drift).average().orElse(0)))
                .filter(b -> b.mistakes() > 0 || b.drift() > NOTICEABLE_DRIFT)
                .sorted(Comparator.comparingDouble(Bar::mistakeRate).thenComparingDouble(Bar::drift).reversed())
                .limit(BARS_TO_SUGGEST)
                .toList();
    }

    private static List<Event> events(Melody melody, List<Press> presses) {
        var events = new ArrayList<Event>();
        int position = -1;
        double onset = 0;
        for (var press : presses) {
            if (press.movement() == Movement.STAYED) {
                if (position >= 0) {
                    events.add(new Event(melody.bar(position), Kind.EXTRA, Double.NaN));
                }
                continue;
            }
            var note = melody.notes().get(press.position());
            double tempo = Double.NaN;
            if (press.movement() == Movement.JUMPED) {
                // The engine needs a few notes to notice a jump. They looked like
                // mistakes in the old place but were right in the new one.
                while (!events.isEmpty() && events.get(events.size() - 1).kind() != Kind.RIGHT) {
                    events.remove(events.size() - 1);
                }
            } else {
                for (int skipped = position + 1; skipped < press.position(); skipped++) {
                    events.add(new Event(melody.bar(skipped), Kind.MISSED, Double.NaN));
                }
                if (position >= 0) {
                    tempo = (press.time() - onset) / (note.beat() - melody.notes().get(position).beat());
                }
            }
            var kind = press.pitch() == note.pitch() ? Kind.RIGHT : Kind.WRONG;
            events.add(new Event(melody.bar(press.position()), kind, tempo));
            position = press.position();
            onset = press.time();
        }
        return events;
    }

    private static Bar bar(Map.Entry<Integer, List<Event>> entry, double tempo) {
        int right = count(entry.getValue(), Kind.RIGHT);
        return new Bar(entry.getKey(), right, entry.getValue().size() - right, drift(entry.getValue(), tempo));
    }

    private static double drift(List<Event> events, double tempo) {
        return median(events.stream().mapToDouble(e -> Math.abs(e.secondsPerBeat() / tempo - 1)));
    }

    private static int count(List<Event> events, Kind kind) {
        return (int) events.stream().filter(e -> e.kind() == kind).count();
    }

    /** Median of the known values, or 0 if there are none. */
    private static double median(DoubleStream values) {
        double[] sorted = values.filter(Double::isFinite).toArray();
        Arrays.sort(sorted);
        return sorted.length == 0 ? 0 : sorted[sorted.length / 2];
    }
}
