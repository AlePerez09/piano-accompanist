package accompanist.practice;

import static org.assertj.core.api.Assertions.assertThat;

import accompanist.practice.Press.Movement;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class CoachTest {
    /** Four bars of rising quarter notes. */
    private final PlayerPart melody = PlayerPart.of(
            IntStream.range(0, 16).mapToObj(i -> new PlayerPart.Note(i, 60 + i)).toList(), 4);

    private Press advance(double time, int note) {
        return new Press(time, 60 + note, note, Movement.ADVANCED);
    }

    private List<Press> steady(int from, int to) {
        return new ArrayList<>(IntStream.range(from, to).mapToObj(i -> advance(i * 0.5, i)).toList());
    }

    @Test
    void cleanPerformanceNeedsNoPractice() {
        var review = Coach.review(melody, steady(0, 16));
        assertThat(review.accuracy()).isEqualTo(1);
        assertThat(review.drift()).isZero();
        assertThat(review.bars()).hasSize(4);
        assertThat(Coach.focus(List.of(review))).isEmpty();
    }

    @Test
    void countsEachKindOfMistakeInItsBar() {
        var presses = steady(0, 16);
        presses.set(5, new Press(2.5, 70, 5, Movement.ADVANCED)); // wrong pitch, bar 2
        presses.remove(9); // missed, bar 3
        presses.add(new Press(7.6, 90, 15, Movement.STAYED)); // extra, bar 4
        var review = Coach.review(melody, presses);
        assertThat(review.wrong()).isEqualTo(1);
        assertThat(review.missed()).isEqualTo(1);
        assertThat(review.extra()).isEqualTo(1);
        assertThat(review.bars()).extracting(Coach.Bar::mistakes).containsExactly(0, 1, 1, 1);
    }

    @Test
    void notesPlayedWhileTheEngineNoticesAJumpAreNotMistakes() {
        var presses = steady(0, 8);
        presses.add(new Press(4.0, 60, 8, Movement.ADVANCED)); // really note 0 again
        presses.add(new Press(4.5, 61, 1, Movement.JUMPED));
        assertThat(Coach.review(melody, presses).accuracy()).isEqualTo(1);
    }

    @Test
    void unevenTimingIsWorthPractising() {
        var presses = steady(0, 12);
        IntStream.range(12, 16).forEach(i -> presses.add(advance(5.5 + (i - 11) * 0.8, i)));
        var focus = Coach.focus(List.of(Coach.review(melody, presses)));
        assertThat(focus).extracting(Coach.Bar::bar).containsExactly(4);
        assertThat(focus.get(0).drift()).isBetween(0.59, 0.61);
    }

    /** Two bars with a C major chord on each beat. */
    private final PlayerPart chords = PlayerPart.of(
            IntStream.range(0, 24).mapToObj(i -> new PlayerPart.Note(i / 3, 60 + new int[] {0, 4, 7}[i % 3])).toList(), 4);

    private List<Press> chord(int step, int... pitches) {
        return IntStream.range(0, pitches.length).mapToObj(i -> new Press(step * 0.5 + i * 0.01, pitches[i], step,
                i == 0 ? Movement.ADVANCED : chords.steps().get(step).pitches().contains(pitches[i])
                        ? Movement.COMPLETED : Movement.STAYED)).toList();
    }

    @Test
    void everyNoteOfAChordCounts() {
        var presses = new ArrayList<Press>();
        presses.addAll(chord(0, 60, 64, 67)); // complete
        presses.addAll(chord(1, 60, 65, 67)); // one wrong
        presses.addAll(chord(2, 64, 67)); // one missed
        presses.addAll(chord(3, 60, 64, 67, 71)); // one extra
        var review = Coach.review(chords, presses);
        assertThat(review.right()).isEqualTo(10);
        assertThat(review.wrong()).isEqualTo(1);
        assertThat(review.missed()).isEqualTo(1);
        assertThat(review.extra()).isEqualTo(1);
        assertThat(review.drift()).isLessThan(0.01);
    }

    @Test
    void leavingAChordToStartAgainIsNotAMistake() {
        var presses = new ArrayList<>(chord(4, 60));
        presses.add(new Press(3, 60, 0, Movement.JUMPED));
        presses.add(new Press(3.01, 64, 0, Movement.COMPLETED));
        presses.add(new Press(3.02, 67, 0, Movement.COMPLETED));
        // Starting in bar 2 also skips bar 1, which an ordinary start counts as missed.
        assertThat(Coach.review(chords, presses).bars()).extracting(Coach.Bar::mistakes).containsExactly(12, 0);
    }

    @Test
    void repeatingBarsReviewsOnlyThoseBars() {
        var presses = new ArrayList<Press>();
        for (int time = 0; time < 3; time++) {
            for (int note = 4; note < 8; note++) {
                presses.add(new Press(time * 2 + note * 0.5, 60 + note, note,
                        note == 4 ? Movement.JUMPED : Movement.ADVANCED));
            }
        }
        var review = Coach.review(melody, presses);
        assertThat(review.accuracy()).isEqualTo(1);
        assertThat(review.firstBar()).isEqualTo(2);
        assertThat(review.lastBar()).isEqualTo(2);
        assertThat(review.drift()).isZero();
    }

    @Test
    void choosingAnotherBarIsNotAMistake() {
        var presses = steady(0, 6);
        presses.add(new Press(5, 40, -1, Movement.STAYED)); // Before finding the first key there.
        presses.add(new Press(9, 60 + 12, 12, Movement.JUMPED));
        IntStream.range(13, 16).forEach(i -> presses.add(advance(9 + (i - 12) * 0.5, i)));
        var review = Coach.review(melody, presses);
        assertThat(review.accuracy()).isEqualTo(1);
        assertThat(review.bars()).extracting(Coach.Bar::bar).containsExactly(1, 2, 4);
        assertThat(review.drift()).isZero();
    }
}
