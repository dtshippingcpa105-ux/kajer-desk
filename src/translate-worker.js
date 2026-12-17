const runtimeDirectory = new URL('../vendor/translation/', import.meta.url);
const modelDirectory = new URL('../translation-models/', import.meta.url);
let model;

async function loadModel() {
  const { env, MarianTokenizer, AutoModelForSeq2SeqLM, TranslationPipeline } =
    await import('../vendor/translation/transformers.mjs');
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.localModelPath = modelDirectory.href;
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.wasmPaths = {
    mjs: new URL('ort-wasm-simd-threaded.mjs', runtimeDirectory).href,
    wasm: new URL('ort-wasm-simd-threaded.wasm', runtimeDirectory).href
  };
  const modelId = 'udgamlabs/Paar-en-bn';
  async function readTokenizer(name) {
    const response = await fetch(new URL(`${modelId}/${name}`, modelDirectory));
    if (!response.ok) throw new Error(`Missing tokenizer asset: ${name}`);
    return response.json();
  }
  const [tokenizerJson, tokenizerConfig, engine] = await Promise.all([
    readTokenizer('tokenizer.json'),
    readTokenizer('tokenizer_config.json'),
    AutoModelForSeq2SeqLM.from_pretrained(modelId, { local_files_only: true, device: 'wasm', dtype: 'q8' })
  ]);
  const tokenizer = new MarianTokenizer(tokenizerJson, tokenizerConfig);
  return new TranslationPipeline({ task: 'translation', tokenizer, model: engine });
}

function segments(line) {
  const words = line.trim().match(/\S{1,230}/gu) ?? [];
  const chunks = [];
  let chunk = '';
  for (const word of words) {
    if (chunk && chunk.length + word.length > 230) {
      chunks.push(chunk);
      chunk = '';
    }
    chunk = chunk ? `${chunk} ${word}` : word;
    if (/[.!?]$/.test(word) && chunk.length >= 120) {
      chunks.push(chunk);
      chunk = '';
    }
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

self.addEventListener('message', async ({ data }) => {
  const { id, text } = data;
  try {
    model ??= loadModel().catch(error => {
      model = undefined;
      throw error;
    });
    const translate = await model;
    const result = [];
    const lines = text.split('\n');
    for (const [index, line] of lines.entries()) {
      const translated = [];
      for (const chunk of segments(line)) {
        const [output] = await translate(chunk, { max_new_tokens: 180, num_beams: 3 });
        translated.push(output.translation_text);
      }
      result.push(translated.join(' '));
      self.postMessage({ id, progress: (index + 1) / lines.length });
    }
    self.postMessage({ id, text: result.join('\n') });
  } catch (error) {
    console.error('Translation initialization or inference failed:', error);
    self.postMessage({ id, error: true });
  }
});
