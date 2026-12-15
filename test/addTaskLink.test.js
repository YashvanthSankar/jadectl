import { describe, it } from "node:test";
import { expect } from "./expect.js";
import { addTaskLink } from "../src/agent.js";

const server = "https://jade.example.test";

describe("addTaskLink: where the 'nothing to do' line sends the person", () => {
  it("prints the parsed http(s) address the server sent", () => {
    expect(addTaskLink({ addTaskUrl: "https://jade.example.test/tasks" }, server)).toBe("https://jade.example.test/tasks");
    expect(addTaskLink({ addTaskUrl: "http://localhost:3000/tasks" }, server)).toBe("http://localhost:3000/tasks");
    expect(addTaskLink({ addTaskUrl: "  https://jade.example.test/tasks  " }, server)).toBe("https://jade.example.test/tasks");
  });

  it("falls back to this server's /tasks for any other scheme, non-address or over-long text", () => {
    for (const bad of ["javascript:alert(1)", "ftp://x.test/tasks", "file:///etc/passwd", "data:text/html,hi", "not a url", "", `https://a.test/${"x".repeat(400)}`]) {
      expect(addTaskLink({ addTaskUrl: bad }, server), bad).toBe(`${server}/tasks`);
    }
  });

  it("falls back when the address carries a newline, a tab or any other control character", () => {
    for (const bad of ["https://a.test/x\nFAKE LINE", "https://a.test/x\r\nFAKE", "https://a.test/x\rY", "https://a.test/x\tY", "https://a.test/\u0007", "https://a.test/\u0000", "https://a.test/\u001b[31mred", "https://a.test/\u007f", "https://a.test/a b"]) {
      expect(addTaskLink({ addTaskUrl: bad }, server), JSON.stringify(bad)).toBe(`${server}/tasks`);
    }
  });

  it("falls back when the server sent nothing usable", () => {
    expect(addTaskLink({}, server)).toBe(`${server}/tasks`);
    expect(addTaskLink(null, server)).toBe(`${server}/tasks`);
    expect(addTaskLink(undefined, server)).toBe(`${server}/tasks`);
    expect(addTaskLink({ addTaskUrl: 42 }, server)).toBe(`${server}/tasks`);
  });
});
