#!/usr/bin/env node


/**
 * vecpdf — CLI entry point
 * WHY this file exists:
 *   - This is the program the user runs on the command line: `vecpdf ...`
 *   - It parses flags/args and calls our library code in src/processor.js
 *   - shebang is necessary
 *
 * NOTES:
 *   - keep logic in src/ so the CLI stays small and easy to read.
 *   - Read the version from package.json so it never goes out of sync.
 */

const { Command } = require('commander');
const chalk = require('chalk');
const ora = require('ora');
const path = require('path');
const fs = require('fs-extra');
const { processPDF, queryVectorDB } = require('../src/processor');

// Create a new CLI program
const program = new Command();
program.name('vecpdf');

// Keep CLI version synced with package.json (no hard-coding!)
program.version(require('../package.json').version);

// PROCESS COMMAND
program
  .command('process')
  .description('Process a PDF and build/update a ChromaDB vector store (HTTP server)')
  .argument('<pdf-path>', 'Path to the PDF file to process')
  // NOTE: We no longer use a local DB path because we talk to a Chroma HTTP server.
  // Kept options: collection, chunk-size, python-script, keep-existing, id-prefix.
  .option('-c, --collection <name>', 'Collection name in ChromaDB', 'documents')
  .option('-s, --chunk-size <size>', 'Token chunk size for text splitting', '500')
  .option('--python-script <path>', 'Path to a custom Python script (advanced)')
  .option('--keep-existing', 'Append to the existing collection instead of recreating it', false)
  .option('--id-prefix <prefix>', 'Custom prefix for new chunk IDs (helps avoid collisions)', 'chunk_')
  .action(async (pdfPath, options) => {
    const spinner = ora('Starting PDF processing...').start();

    try {
      // 1) Resolve and sanity-check the PDF path
      const fullPdfPath = path.resolve(pdfPath);
      if (!(await fs.pathExists(fullPdfPath))) {
        throw new Error(`PDF file not found: ${fullPdfPath}`);
      }

      spinner.text = 'Extracting text + indexing vectors...';

      // 2) Call library function with parsed options
      const result = await processPDF(fullPdfPath, {
        collectionName: options.collection,
        chunkSize: parseInt(options.chunkSize, 10), // explicit base 10 (Windows-friendly)
        pythonScript: options.pythonScript || null,
        keepExisting: !!options.keepExisting,
        idPrefix: options.idPrefix
      });

      spinner.succeed(chalk.green('✅ Processing completed'));
      console.log(chalk.blue('\nSummary:'));
      console.log(chalk.white(`  Chunks created:   ${result.chunksProcessed}`));
      console.log(chalk.white(`  Chunks indexed:   ${result.indexed_chunks}`));
      console.log(chalk.white(`  Chroma server:    ${result.chromaUrl}`));
      console.log(chalk.white(`  Collection:       ${result.collectionName}`));

      // 4) Show a tiny usage example to encourage querying
      console.log(chalk.yellow('\nNext step: try a query'));
      console.log(chalk.gray(`  vecpdf query "your topic" -c "${result.collectionName}" -n 3`));
    } catch (err) {
      spinner.fail(chalk.red('Processing failed'));
      console.error(chalk.red(err.message));
      process.exit(1);
    }
  });

// QUERY COMMAND
program
  .command('query')
  .description('Query an existing ChromaDB collection (HTTP server)')
  .argument('<query-text>', 'Text to search for')
  .option('-c, --collection <name>', 'Collection name', 'documents')
  .option('-n, --results <number>', 'Number of results to return', '5')
  .option('--full', 'Show full text for each result (instead of a short preview)', false)
  .action(async (queryText, options) => {
    const spinner = ora('Searching vector database...').start();

    try {
      // NOTE: We use a Chroma HTTP server, so there is no local DB path to resolve.
      const dbPath = null; // using HTTP server; no local DB path
      const nResults = parseInt(options.results, 10); // explicit base 10

      const results = await queryVectorDB(dbPath, options.collection, queryText, nResults);

      spinner.succeed(chalk.green('🔎 Search completed'));

      console.log(chalk.blue(`\n📝 Results for: "${queryText}"`));
      console.log(chalk.white(`  Collection: ${options.collection}`));
      console.log(chalk.white(`  Returned:   ${nResults}`));

      // Print matches. If --full, print full doc; else print a short preview
      const docs = results.documents?.[0] || [];
      docs.forEach((doc, i) => {
        console.log(chalk.yellow(`\n#${i + 1}`));
        if (options.full) {
          // WHY: Sometimes we want to copy/paste the full match for inspection.
          console.log(chalk.white(doc));
        } else {
          const preview = doc.length > 300 ? doc.slice(0, 300) + '…' : doc;
          console.log(chalk.white(preview));
        }
      });
    } catch (err) {
      spinner.fail(chalk.red('❌ Search failed'));
      console.error(chalk.red(err.message));
      process.exit(1);
    }
  });

// Parse the CLI args and run the chosen command
program.parse();