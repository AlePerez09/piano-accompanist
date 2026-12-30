package accompanist.practice;

import static org.assertj.core.api.Assertions.assertThat;

import accompanist.practice.Press.Movement;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class CoachTest {
    /** Four bars of rising quarter notes. */
    private final Melody melody = new Melody(
            IntStream.range(0, 16).mapToObj(i -> new Melody.Note(i, 60 + i)).toList(), 4);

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
}
