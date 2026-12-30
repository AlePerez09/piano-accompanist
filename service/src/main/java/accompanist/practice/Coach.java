package accompanist.practice;

import accompanist.practice.PlayerPart.Step;
import accompanist.practice.Press.Movement;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.ToIntFunction;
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

    public record Review(int right, int wrong, int missed, int extra, double accuracy, double drift, List<Bar> bars) {
        /** The range of bars played, or 0 if there were none. */
        public int firstBar() {
            return bars.isEmpty() ? 0 : bars.get(0).bar();
        }

        public int lastBar() {
            return bars.isEmpty() ? 0 : bars.get(bars.size() - 1).bar();
        }
    }

    /** One time the player reached a step, and how it went. */
    private static final class Visit {
        final int bar;
        final int notes;
        /** Tempo implied by the gap before this step, or NaN if unknown. */
        final double secondsPerBeat;
        final Set<Integer> heard = new HashSet<>();
        int stray;
        /** The player went elsewhere, so notes left out here were not mistakes. */
        boolean abandoned;

        Visit(int bar, int notes, double secondsPerBeat) {
            this.bar = bar;
            this.notes = notes;
            this.secondsPerBeat = secondsPerBeat;
        }

        int right() {
            return heard.size();
        }

        private int absent() {
            return abandoned ? 0 : notes - right();
        }

        /** A stray key and an absent note are one mistake: a wrong note. */
        int wrong() {
            return Math.min(stray, absent());
        }

        int missed() {
            return absent() - wrong();
        }

        int extra() {
            return stray - wrong();
        }

        int mistakes() {
            return wrong() + missed() + extra();
        }
    }

    private Coach() {}

    public static Review review(PlayerPart part, List<Press> presses) {
        var visits = visits(part, presses);
        double tempo = median(visits.stream().mapToDouble(v -> v.secondsPerBeat));

        var byBar = new TreeMap<Integer, List<Visit>>();
        for (var visit : visits) {
            byBar.computeIfAbsent(visit.bar, b -> new ArrayList<>()).add(visit);
        }
        var bars = byBar.entrySet().stream()
                .map(e -> new Bar(e.getKey(), sum(e.getValue(), Visit::right),
                        sum(e.getValue(), Visit::mistakes), drift(e.getValue(), tempo)))
                .filter(b -> b.right() + b.mistakes() > 0)
                .toList();

        int right = sum(visits, Visit::right);
        int all = right + sum(visits, Visit::mistakes);
        return new Review(right, sum(visits, Visit::wrong), sum(visits, Visit::missed), sum(visits, Visit::extra),
                all == 0 ? 0 : (double) right / all, drift(visits, tempo), bars);
    }

    /** Totals for each bar over the first few of these reviews: put the latest first. */
    public static List<Bar> bars(List<Review> reviews) {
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
                .toList();
    }

    /** The bars most worth practising, judged like {@link #bars}. */
    public static List<Bar> focus(List<Review> reviews) {
        return bars(reviews).stream()
                .filter(b -> b.mistakes() > 0 || b.drift() > NOTICEABLE_DRIFT)
                .sorted(Comparator.comparingDouble(Bar::mistakeRate).thenComparingDouble(Bar::drift).reversed())
                .limit(BARS_TO_SUGGEST)
                .toList();
    }

    private static List<Visit> visits(PlayerPart part, List<Press> presses) {
        var visits = new ArrayList<Visit>();
        int position = -1;
        double onset = 0;
        for (var press : presses) {
            Visit current = visits.isEmpty() ? null : visits.get(visits.size() - 1);
            if (press.position() < 0) {
                continue; // A stray key before beginning, or after choosing another bar.
            }
            if (press.movement() == Movement.STAYED || press.movement() == Movement.COMPLETED) {
                if (current != null) {
                    record(current, part.steps().get(position), press.pitch());
                }
                continue;
            }
            var step = part.steps().get(press.position());
            double tempo = Double.NaN;
            if (press.movement() == Movement.JUMPED) {
                // The engine needs a few notes to notice a jump. They looked like
                // mistakes in the old place but were right in the new one.
                while (!visits.isEmpty() && visits.get(visits.size() - 1).right() == 0) {
                    visits.remove(visits.size() - 1);
                }
                if (!visits.isEmpty()) {
                    visits.get(visits.size() - 1).stray = 0;
                    visits.get(visits.size() - 1).abandoned = true;
                }
            } else {
                for (int skipped = position + 1; skipped < press.position(); skipped++) {
                    visits.add(new Visit(part.bar(skipped), part.steps().get(skipped).pitches().size(), Double.NaN));
                }
                if (position >= 0) {
                    tempo = (press.time() - onset) / (step.beat() - part.steps().get(position).beat());
                }
            }
            var visit = new Visit(part.bar(press.position()), step.pitches().size(), tempo);
            record(visit, step, press.pitch());
            visits.add(visit);
            position = press.position();
            onset = press.time();
        }
        return visits;
    }

    private static void record(Visit visit, Step step, int pitch) {
        if (!step.pitches().contains(pitch) || !visit.heard.add(pitch)) {
            visit.stray++;
        }
    }

    private static double drift(List<Visit> visits, double tempo) {
        return median(visits.stream().mapToDouble(v -> Math.abs(v.secondsPerBeat / tempo - 1)));
    }

    private static int sum(List<Visit> visits, ToIntFunction<Visit> count) {
        return visits.stream().mapToInt(count).sum();
    }

    /** Median of the known values, or 0 if there are none. */
    private static double median(DoubleStream values) {
        double[] sorted = values.filter(Double::isFinite).toArray();
        Arrays.sort(sorted);
        return sorted.length == 0 ? 0 : sorted[sorted.length / 2];
    }
}
