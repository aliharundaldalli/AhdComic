// A stand-in for an OpenAI-compatible translation API, for manual and browser tests. It never leaves this computer.
//   node tests/mock-llm.mjs [port]        then in the app: Translator -> Custom address -> http://127.0.0.1:<port>/v1, any key
// The model name selects the behaviour:
//   mock-good     a clean JSON array, one translation per line ("[xx] " + the source line)
//   mock-fenced   the same, wrapped in a Markdown code fence with chatter before and after
//   mock-broken   text that is not JSON at all
//   mock-short    a JSON array with one line too few
//   mock-evil     translations that contain HTML, script and attribute-breaking text
import http from 'node:http';
const PORT = Number(process.argv[2]) || 4761;
const EVIL = ['<img src=x onerror="window.__xss=1">', '<script>window.__xss=2</script>', '"><svg onload=window.__xss=3>', "javascript:window.__xss=4 ' \" ` </textarea><b>bold</b>"];
const log = [];
http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    log.push({ method: req.method, url: req.url, auth: (req.headers.authorization || '').replace(/(Bearer .{4}).*/, '$1…') });
    if (req.url === '/log') return send(200, log);
    if (req.url === '/v1/models') return send(200, { data: ['mock-good', 'mock-fenced', 'mock-broken', 'mock-short', 'mock-evil'].map((id) => ({ id })) });
    if (req.url !== '/v1/chat/completions') return send(404, { error: { message: 'not found' } });
    let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(400, { error: { message: 'bad json' } }); }
    const user = String(body.messages?.at(-1)?.content ?? '');
    let lines = []; try { lines = JSON.parse(user.slice(user.lastIndexOf('Lines:\n') + 7)); } catch { lines = []; }
    const good = lines.map((s) => '[xx] ' + s);
    const content = {
      'mock-good': JSON.stringify(good),
      'mock-fenced': 'Sure! Here is the translation:\n```json\n' + JSON.stringify(good, null, 1) + '\n```\nLet me know if you need anything else.',
      'mock-broken': 'I am sorry, I cannot do that { not json',
      'mock-short': JSON.stringify(good.slice(1)),
      'mock-evil': JSON.stringify(lines.map((_, i) => EVIL[i % EVIL.length])),
    }[body.model] ?? JSON.stringify(good);
    send(200, { choices: [{ message: { role: 'assistant', content } }] });
  });
}).listen(PORT, '127.0.0.1', () => console.log(`mock LLM: http://127.0.0.1:${PORT}/v1`));
