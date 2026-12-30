package accompanist.practice;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import java.util.Arrays;
import java.util.Collections;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(properties = "spring.datasource.url=jdbc:h2:mem:test")
@AutoConfigureMockMvc
@Transactional
class PracticeApiTest {
    @Autowired
    private MockMvc http;

    private static final String ODE = "/api/pieces/ode-to-joy";

    private ResultActions keepTake(String piece, String hands, byte[] midi) throws Exception {
        return http.perform(put(piece + "/takes/" + hands).contentType("audio/midi").content(midi));
    }

    private ResultActions save(String presses) throws Exception {
        keepTake(ODE, "0", odeToJoy()).andExpect(status().isOk());
        return http.perform(post(ODE + "/takes/0/sessions")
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
        http.perform(get(ODE + "/takes/0/progress"))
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
        http.perform(get("/api/pieces/nope/source.mid")).andExpect(status().isNotFound());
        http.perform(get("/api/pieces/nope/takes/0/progress")).andExpect(status().isNotFound());
        keepTake("/api/pieces/nope", "0", odeToJoy()).andExpect(status().isNotFound());
    }

    private ResultActions upload(String title, byte[] midi) throws Exception {
        return http.perform(post("/api/pieces").param("title", title).contentType("audio/midi").content(midi));
    }

    private byte[] odeToJoy() throws Exception {
        return http.perform(get(ODE + "/source.mid")).andReturn().getResponse().getContentAsByteArray();
    }

    @Test
    void addedPiecesCanBePractisedAndRemoved() throws Exception {
        String body = upload("  My song ", odeToJoy()).andExpect(status().isCreated())
                .andExpect(jsonPath("$.title").value("My song"))
                .andReturn().getResponse().getContentAsString();
        String piece = "/api/pieces/" + JsonPath.read(body, "$.id");
        http.perform(get("/api/pieces")).andExpect(jsonPath("$[1].title").value("My song"));
        http.perform(get(piece + "/source.mid")).andExpect(content().bytes(odeToJoy()));
        keepTake(piece, "0", odeToJoy()).andExpect(content().bytes(odeToJoy()));
        http.perform(post(piece + "/takes/0/sessions").contentType(MediaType.APPLICATION_JSON).content(
                "{\"presses\":[{\"time\":0,\"pitch\":64,\"position\":0,\"movement\":\"ADVANCED\"}]}"))
                .andExpect(jsonPath("$.sessions.length()").value(1));

        http.perform(delete(piece)).andExpect(status().isNoContent());
        http.perform(get(piece + "/takes/0/progress")).andExpect(status().isNotFound());
        http.perform(get("/api/pieces")).andExpect(jsonPath("$.length()").value(1));
    }

    @Test
    void rejectsUnusableUploads() throws Exception {
        upload("Song", "not midi".getBytes()).andExpect(status().isBadRequest());
        upload("Song", new byte[2_000_001]).andExpect(status().isBadRequest());
        upload(" ", odeToJoy()).andExpect(status().isBadRequest());
        upload("x".repeat(101), odeToJoy()).andExpect(status().isBadRequest());
    }

    @Test
    void eachChoiceOfHandsHasItsOwnHistory() throws Exception {
        save("[{\"time\":0,\"pitch\":64,\"position\":0,\"movement\":\"ADVANCED\"}]").andExpect(status().isCreated());
        keepTake(ODE, "0,1", odeToJoy()).andExpect(status().isOk());
        http.perform(get(ODE + "/takes/0,1/progress")).andExpect(jsonPath("$.sessions.length()").value(0));
        http.perform(get(ODE + "/takes/0/progress")).andExpect(jsonPath("$.sessions.length()").value(1));
    }

    @Test
    void theFirstTakeIsKept() throws Exception {
        var prepared = odeToJoy();
        var later = prepared.clone();
        later[later.length - 5] ^= 1;
        keepTake(ODE, "1-top", prepared).andExpect(content().bytes(prepared));
        keepTake(ODE, "1-top", later).andExpect(content().bytes(prepared));
    }

    @Test
    void renamingKeepsThePieceAndItsHistory() throws Exception {
        String body = upload("bwv 114", odeToJoy()).andReturn().getResponse().getContentAsString();
        String piece = "/api/pieces/" + JsonPath.read(body, "$.id");
        keepTake(piece, "0", odeToJoy());
        http.perform(post(piece + "/takes/0/sessions").contentType(MediaType.APPLICATION_JSON).content(
                "{\"presses\":[{\"time\":0,\"pitch\":64,\"position\":0,\"movement\":\"ADVANCED\"}]}"));

        http.perform(patch(piece).param("title", " Minuet ")).andExpect(status().isNoContent());
        http.perform(get("/api/pieces")).andExpect(jsonPath("$[1].title").value("Minuet"));
        http.perform(get(piece + "/takes/0/progress")).andExpect(jsonPath("$.sessions.length()").value(1));

        http.perform(patch(piece).param("title", " ")).andExpect(status().isBadRequest());
        http.perform(patch(piece).param("title", "x".repeat(101))).andExpect(status().isBadRequest());
        http.perform(patch(ODE).param("title", "Mine")).andExpect(status().isNotFound());
    }

    /** For example, two tabs opening the same piece for the first time. */
    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void keepsOneTakeWhenSeveralArriveTogether() throws Exception {
        byte[] midi = odeToJoy();
        var pages = Executors.newFixedThreadPool(8);
        try {
            var results = pages.invokeAll(Collections.nCopies(8, () ->
                    keepTake(ODE, "9", midi).andReturn().getResponse().getStatus()));
            for (var result : results) {
                assertEquals(200, result.get());
            }
        } finally {
            pages.shutdown();
        }
    }

    @Test
    void rejectsUnusableTakes() throws Exception {
        keepTake(ODE, "left", odeToJoy()).andExpect(status().isBadRequest());
        keepTake(ODE, "0", "not midi".getBytes()).andExpect(status().isBadRequest());
        keepTake(ODE, "0", Arrays.copyOf(odeToJoy(), 60)).andExpect(status().isBadRequest());
        keepTake(ODE, "0", new byte[2_000_001]).andExpect(status().isBadRequest());
    }

    @Test
    void includedPieceCannotBeRemoved() throws Exception {
        http.perform(delete("/api/pieces/ode-to-joy")).andExpect(status().isNotFound());
        http.perform(get(ODE + "/source.mid")).andExpect(status().isOk());
    }
}
