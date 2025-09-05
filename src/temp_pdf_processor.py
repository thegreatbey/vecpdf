import sys, json
try:
    import fitz  # PyMuPDF
except Exception as e:
    print(json.dumps({"error": f"PyMuPDF import failed: {e}"}), file=sys.stderr)
    sys.exit(1)

# tiktoken is nice-to-have (token-aware chunking). If missing, we fallback to char-based.
try:
    import tiktoken
except Exception:
    tiktoken = None

def extract_text_from_pdf(pdf_path):
    """Extract text from PDF; join lines so chunks read naturally."""
    text = ""
    doc = fitz.open(pdf_path)
    for page in doc:
        page_text = page.get_text("text")
        cleaned = " ".join(page_text.split("\n"))
        text += cleaned + " "
    doc.close()
    return text.strip()

def split_by_tokens(text, max_tokens=500):
    """Use tiktoken if available; fallback to rough char-size chunks otherwise."""
    if tiktoken is None:
        # ~4 chars ≈ 1 token (very rough). This fallback keeps code simple for students.
        est = max_tokens * 4
        return [text[i:i+est] for i in range(0, len(text), est)]

    enc = tiktoken.get_encoding("cl100k_base")
    toks = enc.encode(text)
    chunks = []
    for i in range(0, len(toks), max_tokens):
        chunk_tokens = toks[i:i+max_tokens]
        chunks.append(enc.decode(chunk_tokens))
    return chunks

if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(json.dumps({"error": "Usage: script <pdf_path> <chunk_size>"}), file=sys.stderr)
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
