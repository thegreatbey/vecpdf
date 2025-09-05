import fitz

def main():
    # Create a simple one-page PDF with enough text for chunking tests
    doc = fitz.open()
    page = doc.new_page()
    text = (
        "VecPDF sample document\n\n"
        "This PDF is used to test the end-to-end flow:\n"
        "- Extract text with PyMuPDF\n"
        "- Split into chunks with tiktoken\n"
        "- Create local embeddings with sentence-transformers\n"
        "- Store and query using ChromaDB (persistent on disk)\n\n"
        "This is a second paragraph with a few more words to make sure chunking has enough content to work with.\n"
    )
    page.insert_text((72, 72), text, fontsize=12)
    doc.save("sample.pdf")
    doc.close()
    print("sample.pdf created")

if __name__ == "__main__":
    main()

import fitz

# Create a simple one-page PDF with enough text to test chunking
doc = fitz.open()
page = doc.new_page()
text = """VecPDF sample document

This PDF is used to test the end-to-end flow:
- Extract text with PyMuPDF
- Split into chunks with tiktoken
- Create local embeddings with sentence-transformers
- Store and query using ChromaDB (persistent on disk)

This is a second paragraph with a few more words to make sure chunking has enough content to work with.
"""
page.insert_text((72, 72), text, fontsize=12)
doc.save("sample.pdf")
doc.close()
