package accompanist.practice;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import java.util.Arrays;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(properties = "spring.datasource.url=jdbc:h2:mem:test")
@AutoConfigureMockMvc
@Transactional
class PracticeApiTest {
    @Autowired
    private MockMvc http;

    private ResultActions save(String presses) throws Exception {
        return http.perform(post("/api/pieces/ode-to-joy/sessions")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"presses\":" + presses + "}"));
    }

    @Test
    void savedSessionsAppearInProgress() throws Exception {
        // The piece opens E E F G; the third note here is wrong.
        save("""
                [{"time":0.0,"pitch":64,"position":0,"movement":"ADVANCED"},
                 {"time":0.5,"pitch":64,"position":1,"movement":"ADVANCED"},
                 {"time":1.0,"pitch":66,"position":2,"movement":"ADVANCED"},
                 {"time":1.5,"pitch":67,"position":3,"movement":"ADVANCED"}]""")
                .andExpect(status().isCreated());
        http.perform(get("/api/pieces/ode-to-joy/progress"))
                .andExpect(jsonPath("$.sessions.length()").value(1))
                .andExpect(jsonPath("$.sessions[0].accuracy").value(0.75))
                .andExpect(jsonPath("$.focus[0].bar").value(1));
    }

    @Test
    void rejectsImpossibleSessions() throws Exception {
        save("[]").andExpect(status().isBadRequest());
        save("null").andExpect(status().isBadRequest());
        save("[{\"time\":0,\"pitch\":64,\"position\":999,\"movement\":\"ADVANCED\"}]")
                .andExpect(status().isBadRequest());
        save("[{\"time\":2,\"pitch\":64,\"position\":0,\"movement\":\"ADVANCED\"},"
                + "{\"time\":1,\"pitch\":64,\"position\":1,\"movement\":\"ADVANCED\"}]")
                .andExpect(status().isBadRequest());
    }

    @Test
    void unknownPieceIsNotFound() throws Exception {
        http.perform(get("/api/pieces/nope/progress")).andExpect(status().isNotFound());
    }

    private ResultActions upload(String title, byte[] midi) throws Exception {
        return http.perform(post("/api/pieces").param("title", title).contentType("audio/midi").content(midi));
    }

    private byte[] odeToJoy() throws Exception {
        return http.perform(get("/api/pieces/ode-to-joy/score.mid")).andReturn().getResponse().getContentAsByteArray();
    }

    @Test
    void addedPiecesCanBePractisedAndRemoved() throws Exception {
        String body = upload("  My song ", odeToJoy()).andExpect(status().isCreated())
                .andExpect(jsonPath("$.title").value("My song"))
                .andReturn().getResponse().getContentAsString();
        String piece = "/api/pieces/" + JsonPath.read(body, "$.id");
        http.perform(get("/api/pieces")).andExpect(jsonPath("$[1].title").value("My song"));
        http.perform(get(piece + "/score.mid")).andExpect(content().bytes(odeToJoy()));
        http.perform(post(piece + "/sessions").contentType(MediaType.APPLICATION_JSON).content(
                "{\"presses\":[{\"time\":0,\"pitch\":64,\"position\":0,\"movement\":\"ADVANCED\"}]}"))
                .andExpect(jsonPath("$.sessions.length()").value(1));

        http.perform(delete(piece)).andExpect(status().isNoContent());
        http.perform(get(piece + "/progress")).andExpect(status().isNotFound());
        http.perform(get("/api/pieces")).andExpect(jsonPath("$.length()").value(1));
    }

    @Test
    void rejectsUnusableUploads() throws Exception {
        upload("Song", "not midi".getBytes()).andExpect(status().isBadRequest());
        upload("Song", Arrays.copyOf(odeToJoy(), 60)).andExpect(status().isBadRequest());
        upload("Song", new byte[2_000_001]).andExpect(status().isBadRequest());
        upload(" ", odeToJoy()).andExpect(status().isBadRequest());
        upload("x".repeat(101), odeToJoy()).andExpect(status().isBadRequest());
    }

    @Test
    void includedPieceCannotBeRemoved() throws Exception {
        http.perform(delete("/api/pieces/ode-to-joy")).andExpect(status().isNotFound());
        http.perform(get("/api/pieces/ode-to-joy/progress")).andExpect(status().isOk());
    }
}
