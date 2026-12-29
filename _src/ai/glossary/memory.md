How agents decide what to put in front of the model and how they remember: context engineering and compaction, short-term and long-term memory, retrieval-augmented generation, embeddings, vector search and knowledge graphs.

## A to Z

### Add-only memory

A memory design that only appends facts. A customer who changes their mind ends up with two memories, so retrieval needs recency ranking, metadata filters or invalidation.

Learn more: [Memory frameworks: Letta, Mem0 and Zep](agentic-ai-guide.html#agentbuilders:0.3)

### Agentic RAG

Retrieval where the agent decides when, what and where to search, rewrites queries, follows multi-hop chains and checks whether what it found answers the question, with a cap on the loop.

Learn more: [Agentic RAG](agentic-ai-guide.html#memory:2.1)

### Approximate nearest neighbour (ANN) search

Finding the vectors closest to a query vector quickly by searching an index instead of comparing against every vector. It trades a little recall for large speedups; HNSW and IVF are common index types.

Learn more: [Vector databases for agents: pgvector, Qdrant, Milvus and OpenSearch](agentic-ai-guide.html#memory:2.4)

### BGE

A family of open embedding and reranker models from BAAI that can run on the team's own machines, which suits data that may not leave the network. `bge-m3` is the multilingual choice.

Learn more: [Embedding and reranker models: Voyage, Cohere and BGE](agentic-ai-guide.html#memory:3.1)

### BM25

A classic keyword ranking function that scores documents by how often query terms appear, adjusted for term rarity and document length. Strong for exact identifiers like error codes and table names.

Learn more: [Hybrid search, reranking and evaluation of retrieval](agentic-ai-guide.html#memory:2.2)

### Cache-augmented generation (CAG)

Preloading the documents of a small, stable corpus into a long-context model and caching its runtime state, so queries need no retrieval step. It avoids retrieval latency and errors for that kind of corpus.

Learn more: [Advanced RAG techniques in practice](agentic-ai-guide.html#memory:4.0)

### Checkpoint

A saved snapshot of an agent's state after a step, keyed by thread. Any worker can resume from it after a crash or an approval, which is why tools must be idempotent.

Learn more: [Short-term memory and conversation state](agentic-ai-guide.html#memory:0.2)

### Chroma

An embedded vector store that runs inside the application process and keeps text, metadata and vectors together.

Learn more: [Weaviate, Pinecone, Chroma, LanceDB and FAISS](agentic-ai-guide.html#memory:3.0)

### Chunking

Splitting documents into pieces small enough to embed and retrieve. Good chunks follow the document's structure and carry context such as the title and heading path.

Learn more: [RAG fundamentals for agents](agentic-ai-guide.html#memory:2.0)

### Cohere Embed and Rerank

Cohere's hosted embedding models and its reranker, which scores a shortlist of retrieved chunks against the query.

Learn more: [Embedding and reranker models: Voyage, Cohere and BGE](agentic-ai-guide.html#memory:3.1)

### ColBERT

A late-interaction retrieval model that keeps one vector per token and scores documents by matching query tokens to document tokens. More precise than one vector per chunk, at higher storage cost.

Learn more: [Hybrid search, reranking and evaluation of retrieval](agentic-ai-guide.html#memory:2.2)

### ColPali

A model for retrieving document pages as images using late interaction, so scans, slides, charts and tables need no OCR first. On ViDoRe it scored an average nDCG@5 of 81.3 against 65.1 to 67.0 for the text pipelines the paper tested.

Learn more: [Multimodal and visual-document RAG](agentic-ai-guide.html#memory:4.1)

### Compaction

Replacing older parts of a long conversation with a summary that keeps the goal, decisions, open questions and recent turns, so the agent can keep working without overflowing the context window.

Learn more: [Context window management: compaction, summarisation and caching](agentic-ai-guide.html#memory:0.1)

### Context editing

A beta Claude API feature that clears old tool results or thinking blocks from the context automatically, as a way to keep long agent runs inside the window.

Learn more: [Structured outputs, context editing and compaction](agentic-ai-guide.html#claudeplatform:1.4)

### Context engineering

Deciding what goes into the context window at each step, in what order and how compressed, so the model sees the smallest set of high-signal tokens. The four moves: write, select, compress, isolate.

Learn more: [Context engineering](agentic-ai-guide.html#memory:0.0)

### Context rot

The drop in a model's accuracy as its context grows longer, even within the window limit. A reason to trim, clear and compact rather than append everything.

Learn more: [Context engineering](agentic-ai-guide.html#memory:0.0)

### Contextual retrieval

Adding a short model-written description of where a chunk sits in its document before embedding it, so a chunk like "revenue grew 3%" carries which company and quarter it is about.

Learn more: [RAG fundamentals for agents](agentic-ai-guide.html#memory:2.0)

### Corrective RAG (CRAG)

A RAG variant that grades retrieved documents and, if they look weak, rewrites the query or falls back to another source before answering.

Learn more: [Agentic RAG](agentic-ai-guide.html#memory:2.1)

### Cosine similarity

A measure of how closely two vectors point in the same direction, from minus one to one. The usual way to compare embeddings.

Learn more: [RAG fundamentals for agents](agentic-ai-guide.html#memory:2.0)

### Cross-encoder reranker

A model that reads the query and one candidate together and outputs a relevance score. More accurate than vector similarity but slower, so it reorders only the top results from a first-stage search.

Learn more: [Hybrid search, reranking and evaluation of retrieval](agentic-ai-guide.html#memory:2.2)

### Embedding

A list of numbers that represents the meaning of a piece of text, so that similar meanings sit close together. Created by an embedding model and stored in a vector index.

Learn more: [RAG fundamentals for agents](agentic-ai-guide.html#memory:2.0)

### Embedding quantisation

Storing embedding values as smaller types such as int8 or binary, which shrinks storage further. Voyage offers `output_dtype` and Cohere `embedding_types`.

Learn more: [Embedding and reranker models: Voyage, Cohere and BGE](agentic-ai-guide.html#memory:3.1)

### Episodic memory

Long-term memory of specific past events, such as "last Tuesday's backfill failed because the partition was missing". Useful for learning from earlier runs.

Learn more: [Long-term memory: semantic, episodic and procedural](agentic-ai-guide.html#memory:1.0)

### FAISS

A library of vector index algorithms, not a database: it stores vectors and integer ids only, so metadata and text live in a table the team keeps. `read_index` does no integrity check, so load only files you wrote.

Learn more: [Weaviate, Pinecone, Chroma, LanceDB and FAISS](agentic-ai-guide.html#memory:3.0)

### Forgetting

Deliberately expiring, decaying or deleting memories that are old, wrong or no longer wanted, including on user request. Memory without forgetting slowly fills with noise.

Learn more: [Long-term memory: semantic, episodic and procedural](agentic-ai-guide.html#memory:1.0)

### GraphRAG

Retrieval over a knowledge graph built from documents: entities and relations are extracted, grouped into communities and summarised. Strong for multi-hop and whole-corpus questions where plain vector search fails.

Learn more: [GraphRAG and knowledge graphs for agents](agentic-ai-guide.html#memory:2.3)

### Grounding

Tying a model's answer to retrieved sources or tool results, ideally with citations, so claims can be checked. Grounded is not the same as correct: the source can be wrong.

Learn more: [RAG fundamentals for agents](agentic-ai-guide.html#memory:2.0)

### Hierarchical navigable small world (HNSW)

A graph-based vector index that finds near neighbours by hopping through layers of linked points. Fast and accurate, and the default index in pgvector, Qdrant and many others.

Learn more: [Vector databases for agents: pgvector, Qdrant, Milvus and OpenSearch](agentic-ai-guide.html#memory:2.4)

### Hybrid search

Combining keyword search (BM25) and vector search, usually with reciprocal rank fusion, so both exact identifiers and paraphrased meaning are found.

Learn more: [Hybrid search, reranking and evaluation of retrieval](agentic-ai-guide.html#memory:2.2)

### Hypothetical document embeddings (HyDE)

A query trick: ask the model to write a fake answer, embed that, and search with it. The fake answer often looks more like the real documents than the short question does.

Learn more: [Agentic RAG](agentic-ai-guide.html#memory:2.1)

### Inverted file index (IVF)

A vector index that clusters vectors and searches only the closest clusters. Cheaper to build than HNSW; pgvector offers it as IVFFlat.

Learn more: [Vector databases for agents: pgvector, Qdrant, Milvus and OpenSearch](agentic-ai-guide.html#memory:2.4)

### Knowledge graph

Data stored as entities (nodes) and relations (edges), such as tables, owners and pipelines and how they connect. Agents can traverse it to answer questions that need several hops.

Learn more: [GraphRAG and knowledge graphs for agents](agentic-ai-guide.html#memory:2.3)

### LanceDB

An embedded vector database that keeps vectors and data together in files and runs inside the application.

Learn more: [Weaviate, Pinecone, Chroma, LanceDB and FAISS](agentic-ai-guide.html#memory:3.0)

### Late interaction

Scoring query and document through one vector per token instead of one vector per chunk, as in ColBERT, so detail is not squeezed into a single point. The index is larger.

Learn more: [Advanced RAG techniques in practice](agentic-ai-guide.html#memory:4.0)

### Long-term memory

Information an agent keeps across sessions, such as user preferences, facts and lessons, stored outside the model and recalled when relevant. Usually split into semantic, episodic and procedural memory.

Learn more: [Long-term memory: semantic, episodic and procedural](agentic-ai-guide.html#memory:1.0)

### Lost in the middle

The finding that models use information at the start and end of a long context more reliably than information in the middle. Put key material at the edges and the question after the documents.

Learn more: [Context engineering](agentic-ai-guide.html#memory:0.0)

### Matryoshka embeddings

Embeddings trained so a vector can be cut to its first dimensions and still work. A 256-dimension truncation takes about a quarter of the storage of a 1024-dimension vector.

Learn more: [Embedding and reranker models: Voyage, Cohere and BGE](agentic-ai-guide.html#memory:3.1)

### Mean reciprocal rank (MRR)

A retrieval score that averages, across queries, one divided by the rank of the first correct result. It is used with recall@k to compare embedding models on your own data.

Learn more: [Embedding and reranker models: Voyage, Cohere and BGE](agentic-ai-guide.html#memory:3.1)

### Mem0

An open-source memory layer for agents that extracts facts from conversations, decides whether to add, update or delete memories, and recalls them by similarity. Also offered as a hosted platform.

Learn more: [Memory systems in practice](agentic-ai-guide.html#memory:1.1)

### Memory blocks (Letta)

Pieces of text kept in the agent's context that the model itself can edit, as opposed to archival memory that is searched when needed.

Learn more: [Memory frameworks: Letta, Mem0 and Zep](agentic-ai-guide.html#agentbuilders:0.3)

### Memory consolidation

Merging new information into existing memories: add, update, delete or do nothing, so the store holds one current version of each fact instead of contradictions.

Learn more: [Long-term memory: semantic, episodic and procedural](agentic-ai-guide.html#memory:1.0)

### Memory extraction

Using a model call to pull facts out of conversation for storage, as Mem0 does on each add. It costs a model call per conversation, and attacker text can be stored as a fact.

Learn more: [Memory frameworks: Letta, Mem0 and Zep](agentic-ai-guide.html#agentbuilders:0.3)

### Memory tool

A tool that lets the model read and write its own memory files. Claude's memory tool (`memory_20250818`) issues file commands under `/memories` that your code executes, so you must validate every path.

Learn more: [Memory systems in practice](agentic-ai-guide.html#memory:1.1)

### nDCG

A ranking score from 0 to 100 that rewards putting the right items near the top of the results. ColPali's results use nDCG@5.

Learn more: [Multimodal and visual-document RAG](agentic-ai-guide.html#memory:4.1)

### Optical character recognition (OCR)

Turning an image of text into text. In a plain RAG pipeline, whatever OCR and layout detection miss never reaches the index.

Learn more: [Multimodal and visual-document RAG](agentic-ai-guide.html#memory:4.1)

### pgvector

The PostgreSQL extension that adds vector column types and HNSW and IVFFlat indexes, so embeddings sit next to the rows they describe and filters are plain SQL. The usual first choice on-prem.

Learn more: [Vector databases for agents: pgvector, Qdrant, Milvus and OpenSearch](agentic-ai-guide.html#memory:2.4)

### Pinecone

A managed vector database service. It documents dense, sparse and full-text search, and the team pays for hosting instead of running it.

Learn more: [Weaviate, Pinecone, Chroma, LanceDB and FAISS](agentic-ai-guide.html#memory:3.0)

### Procedural memory

Long-term memory of how to do things: rules, preferences and behaviour, often stored as updated instructions or skills.

Learn more: [Long-term memory: semantic, episodic and procedural](agentic-ai-guide.html#memory:1.0)

### Prompt caching

Reusing the processed state of an identical prompt prefix across requests, at a fraction of the input price and with lower latency. Put stable content (system prompt, tools) first and never put timestamps in the prefix.

Learn more: [Context window management: compaction, summarisation and caching](agentic-ai-guide.html#memory:0.1)

### Query and document input types

The different prefixes many retrieval models expect for the two sides of a search. Voyage and Cohere set them with an `input_type` option, and open models use prompt prefixes.

Learn more: [Embedding and reranker models: Voyage, Cohere and BGE](agentic-ai-guide.html#memory:3.1)

### Query rewriting

Having a model turn the user's question into a better search query, for example by expanding abbreviations, when the user's words do not match the words in the index.

Learn more: [Advanced RAG techniques in practice](agentic-ai-guide.html#memory:4.0)

### Recall@k

The share of relevant documents that appear in the top k results. The first retrieval metric to measure, because the model cannot use what was not retrieved. MRR and nDCG add how high the right results rank.

Learn more: [Hybrid search, reranking and evaluation of retrieval](agentic-ai-guide.html#memory:2.2)

### Reciprocal rank fusion (RRF)

A simple way to merge ranked lists from different searches: each document scores the sum of 1 divided by (k plus its rank) in each list. It needs no score calibration, which is why hybrid search uses it.

Learn more: [Hybrid search, reranking and evaluation of retrieval](agentic-ai-guide.html#memory:2.2)

### Retrieval-augmented generation (RAG)

Answering with a model after retrieving relevant documents and putting them in the prompt. The pipeline: parse, chunk, embed, index, retrieve, rerank, assemble the context, generate, and check citations.

Learn more: [RAG fundamentals for agents](agentic-ai-guide.html#memory:2.0)

### Self-RAG

A method in which the model is trained to decide when to retrieve and to critique whether its answer is supported by what it retrieved.

Learn more: [Agentic RAG](agentic-ai-guide.html#memory:2.1)

### Semantic memory

Long-term memory of facts, such as "the finance team's fiscal year starts in April". Usually stored as short statements with embeddings.

Learn more: [Long-term memory: semantic, episodic and procedural](agentic-ai-guide.html#memory:1.0)

### Server-side compaction

A beta feature where the API writes a summary of older turns, either on demand or when a threshold is reached, so the client needs no bookkeeping.

Learn more: [Structured outputs, context editing and compaction](agentic-ai-guide.html#claudeplatform:1.4)

### Short-term memory

What an agent knows within one conversation or run: the message history and working state, saved per thread with checkpoints.

Learn more: [Short-term memory and conversation state](agentic-ai-guide.html#memory:0.2)

### Store migration

Moving between vector stores by keeping a chunk table (text, metadata and the embedding model name) in PostgreSQL or Parquet and re-upserting into the new store. The index is derived data.

Learn more: [Weaviate, Pinecone, Chroma, LanceDB and FAISS](agentic-ai-guide.html#memory:3.0)

### Temporal knowledge graph

A graph of entities and facts that also records when each fact was true, so a changed fact replaces the old one instead of leaving two conflicting memories. Zep uses this idea.

Learn more: [Memory frameworks: Letta, Mem0 and Zep](agentic-ai-guide.html#agentbuilders:0.3)

### Thread

One conversation or run, identified by a thread id, under which all checkpoints and history are saved. Resuming a thread restores its state.

Learn more: [Short-term memory and conversation state](agentic-ai-guide.html#memory:0.2)

### Tool result clearing

Removing old, bulky tool outputs from the history once they have been used, keeping a short note in their place. Usually the cheapest way to slow context growth.

Learn more: [Context window management: compaction, summarisation and caching](agentic-ai-guide.html#memory:0.1)

### Vector database

A database built to store embeddings and run fast similarity search with filters. On-prem choices include pgvector inside PostgreSQL, Qdrant, Milvus and OpenSearch.

Learn more: [Vector databases for agents: pgvector, Qdrant, Milvus and OpenSearch](agentic-ai-guide.html#memory:2.4)

### ViDoRe

The benchmark introduced with ColPali: page-level retrieval tasks that match queries to page images across text, figures, infographics and tables, in English and French.

Learn more: [Multimodal and visual-document RAG](agentic-ai-guide.html#memory:4.1)

### Visual-document RAG

Retrieval over pages treated as images, useful for scans, slides, forms and infographics where layout and charts carry the answer. Born-digital PDFs with clean text often do not need it.

Learn more: [Multimodal and visual-document RAG](agentic-ai-guide.html#memory:4.1)

### Voyage AI

A provider of hosted embedding and reranker models. Anthropic's embeddings guide names it as an option because Anthropic does not offer its own embedding model.

Learn more: [Embedding and reranker models: Voyage, Cohere and BGE](agentic-ai-guide.html#memory:3.1)

### Weaviate

A vector database that can run locally and fuses BM25 and vector scores in one hybrid call.

Learn more: [Weaviate, Pinecone, Chroma, LanceDB and FAISS](agentic-ai-guide.html#memory:3.0)
