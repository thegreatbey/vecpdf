/**
 * vecpdf — core library functions
 * WHY this file exists:
 *   - Keep the heavy lifting out of the CLI so it’s reusable (and testable).
 *   - This file:
 *       1) Extracts text from a PDF by calling a tiny Python helper
 *       2) Splits text into chunks
 *       3) Writes chunks to a ChromaDB collection over HTTP
 *       4) Provides a helper to query that collection
 *
 * NOTES:
 *   - Call Python because PyMuPDF (fitz) gives very reliable text extraction.
 *   - Chunk by tokens using tiktoken (when available) so LLM contexts make sense.
 *   - Talk to ChromaDB over HTTP (default http://localhost:8000) so users don’t need local folder paths.
 */

const { spawn } = require('child_process');
const fs = require('fs-extra');
const path = require('path');
const { ChromaClient } = require('chromadb');

// UTIL: Pick a Python interpreter
function pickPython() {
  // WHY: Allow pinning a venv interpreter (especially on Windows).
  const fromEnv = (process.env.VECPDF_PYTHON || '').trim();
  if (fromEnv) return fromEnv;

  // Default guesses per OS (these are common; user can override with VECPDF_PYTHON).
  if (process.platform === 'win32') return 'python';
  return 'python3';
}

// STEP 1: Extract text from PDF via a minimal Python helper
async function extractTextFromPDF(pdfPath, chunkSize, customPythonScript) {
  return new Promise((resolve, reject) => {
    const scriptPath = customPythonScript || createDefaultPythonScript();
    const pythonCmd = pickPython();

    const pythonProcess = spawn(pythonCmd, [scriptPath, pdfPath, String(chunkSize)], {
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let output = '';
    let errorOutput = '';

    pythonProcess.stdout.on('data', (d) => (output += d.toString()));
    pythonProcess.stderr.on('data', (d) => (errorOutput += d.toString()));

    pythonProcess.on('close', (code) => {
      // Clean up the temp script on exit (even on errors)
      try { fs.removeSync(scriptPath); } catch {}

      if (code !== 0) {
        // NOTE: The extract phase only requires PyMuPDF + tiktoken
        const hint = `\n\nHint: Ensure extract-time Python packages are installed (in VECPDF_PYTHON or your default python):\n  pip install PyMuPDF tiktoken\n`;
        reject(new Error(`Python script failed: ${errorOutput || 'unknown error'}${hint}`));
        return;
      }
      try {
        const result = JSON.parse(output);
        resolve(result.chunks || []);
      } catch (e) {
        reject(new Error(`Failed to parse Python output: ${e.message}`));
      }
    });

    pythonProcess.on('error', (e) => reject(new Error(`Failed to run Python: ${e.message}`)));
  });
}

// Helper FUNCT: we bundle the Python code as a string to keep the npm package tiny
function createDefaultPythonScript() {
  // WHY: Bundling Python source here keeps the npm package tiny and portable.
  const scriptContent = `
import sys, json
try:
    import fitz  # PyMuPDF
except Exception as e:
    print(json.dumps({"error": f"PyMuPDF import failed: {e}"}), file=sys.stderr)
    sys.exit(1)

# tiktoken is nice-to-have for token-aware chunking. If missing, we fallback to char-based.
try:
    import tiktoken
except Exception:
    tiktoken = None

def extract_text_from_pdf(pdf_path):
    """Extract text from PDF; join lines so chunks read naturally."""
    text = ""
    with fitz.open(pdf_path) as doc:
        for page in doc:
            # WHY: get_text("text") is generally reliable for flowing text
            text += page.get_text("text") + "\\n"
    return text

def split_by_tokens(text, chunk_size):
    """Prefer token-based split if tiktoken is installed; else char-based."""
    if tiktoken is None:
        # Simple char-based fallback (keeps things working without tiktoken)
        return [text[i:i+chunk_size] for i in range(0, len(text), chunk_size)]

    enc = tiktoken.get_encoding("cl100k_base")
    toks = enc.encode(text)
    chunks = []
    for i in range(0, len(toks), chunk_size):
        sub = toks[i:i+chunk_size]
        chunks.append(enc.decode(sub))
    return chunks

if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(json.dumps({"error": "Usage: script.py <pdf_path> <chunk_size>"}), file=sys.stderr)
        sys.exit(1)

    pdf_path = sys.argv[1]
    chunk_size = int(sys.argv[2])

    try:
        text = extract_text_from_pdf(pdf_path)
        chunks = split_by_tokens(text, chunk_size)
        print(json.dumps({
            "chunks": chunks,
            "total_chunks": len(chunks),
            "total_characters": len(text)
        }))
    except Exception as e:
        print(json.dumps({"error": f"Processing failed: {e}"}), file=sys.stderr)
        sys.exit(1)
`;

  // Write to a temporary file we can execute
  const tmpPath = path.join(require('os').tmpdir(), `vecpdf_py_${Date.now()}.py`);
  fs.writeFileSync(tmpPath, scriptContent, 'utf8');
  return tmpPath;
}

// STEP 2: Process + index into ChromaDB over HTTP
async function processPDF(pdfPath, options = {}) {
  const {
    // NOTE: outputDir is kept for backwards-compat, but is unused in HTTP mode. Having it here avoids breaking older callers.
    outputDir = './vectordb',
    collectionName = 'documents',
    chunkSize = 500,
    pythonScript = null,
    keepExisting = false, // if true -> append; else -> delete/recreate
    idPrefix = 'chunk_'   // useful to label different source PDFs
  } = options;

  // NOTE: When using an HTTP Chroma server, there is no local DB directory to create.
  // We keep `outputDir` in options for backward compatibility, BUT IT IS NOT USED.

  // 1) Extract text chunks via Python
  const textChunks = await extractTextFromPDF(pdfPath, chunkSize, pythonScript);

  // 2) Connect to Chroma over HTTP
  const client = new ChromaClient({ path: process.env.CHROMA_URL || 'http://localhost:8000' });

  // 3) Create or reuse the collection
  let collection;
  if (keepExisting) {
    // If it exists, reuse it. If not, create it.
    try {
      collection = await client.getCollection({ name: collectionName });
    } catch {
      collection = await client.createCollection({
        name: collectionName,
        metadata: {
          description: `Vectors from PDF: ${path.basename(pdfPath)}`,
          created: new Date().toISOString()
        }
      });
    }
  } else {
    // Re-create (delete if exists, then create)
    try {
      await client.deleteCollection({ name: collectionName });
    } catch (_) {
      // OK if it didn’t exist. We just want a clean slate.
    }
    collection = await client.createCollection({
      name: collectionName,
      metadata: {
        description: `Vectors from PDF: ${path.basename(pdfPath)}`,
        created: new Date().toISOString()
      }
    });
  }

  // 4) Build IDs AND metadata for each chunk
  const ids = textChunks.map((_, i) => `${idPrefix}${String(i + 1).padStart(5, '0')}`);
  const metadatas = textChunks.map((_, i) => ({
    source: path.basename(pdfPath),
    chunk_index: i
  }));

  // 5) Add the chunks to the collection
  try {
    await collection.add({
      ids,
      documents: textChunks,
      metadatas
    });
  } catch (e) {
    const hint = `\n\nHint: If this error looks like a missing embedder/model, ensure your Chroma setup supports local embeddings.\n` +
                 `For Python-based embeddings, install:\n  pip install chromadb sentence-transformers\n` +
                 `Or use a Chroma build that bundles a local embedding function.`;
    throw new Error(`Failed to index chunks into ChromaDB: ${e.message}${hint}`);
  }

  const chromaUrl = (process.env.CHROMA_URL || 'http://localhost:8000');
  return {
    chunksProcessed: textChunks.length, // how many text chunks we produced
    indexed_chunks: textChunks.length,  // how many we attempted to index
    chromaUrl,
    collectionName
  };
}

// Query helper (simple wrapper around Chroma client)
async function queryVectorDB(dbPath, collectionName, queryText, nResults = 5) {
  // NOTE: dbPath is ignored in HTTP mode. We retain the param so older callers don’t break.
  const client = new ChromaClient({ path: process.env.CHROMA_URL || 'http://localhost:8000' });
  const collection = await client.getCollection({ name: collectionName });

  // Ask Chroma for the nearest neighbors to the text
  const results = await collection.query({
    queryTexts: [queryText],
    nResults
  });

  return results;
}

module.exports = {
  processPDF,
  queryVectorDB
};