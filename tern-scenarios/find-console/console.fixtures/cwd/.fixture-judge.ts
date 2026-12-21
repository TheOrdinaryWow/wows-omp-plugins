const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/systemone") {
      return new Response(null, { status: 404 });
    }
    const { model, state, questions } = (await request.json()) as {
      model: string;
      state: { search: string };
      questions: Record<string, unknown>;
    };
    if (state.search.includes("progress")) await Bun.sleep(8000);
    const answers = Object.fromEntries(
      Object.keys(questions).map((id) => [id, { type: "noul", noul: id === "whole" || id === "s1" ? 0.01 : 0.95 }]),
    );
    return Response.json({ model, answers });
  },
});

const modelsPath = `${process.env.PI_CODING_AGENT_DIR}/models.yml`;
const models = await Bun.file(modelsPath).text();
await Bun.write(modelsPath, models.replace("http://127.0.0.1:2", server.url.origin));
await Bun.write(".fixture-judge-ready", "");
