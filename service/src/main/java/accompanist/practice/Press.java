package accompanist.practice;

/**
 * One key press and what the following engine made of it.
 *
 * @param time     seconds since the session began
 * @param position step of the player's part being played, or -1 before the first
 */
public record Press(double time, int pitch, int position, Movement movement) {
    public enum Movement { STAYED, ADVANCED, JUMPED, COMPLETED }
}
