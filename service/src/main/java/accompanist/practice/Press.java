package accompanist.practice;

/**
 * One key press and what the following engine made of it.
 *
 * @param time     seconds since the session began
 * @param position melody note the engine believes was played last, or -1 before the first
 */
public record Press(double time, int pitch, int position, Movement movement) {
    public enum Movement { STAYED, ADVANCED, JUMPED }
}
