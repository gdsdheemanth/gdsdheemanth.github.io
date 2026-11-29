How agents decide what to put in front of the model and how they remember: context engineering and compaction, short-term and long-term memory, retrieval-augmented generation, embeddings, vector search and knowledge graphs.

## A to Z

### Agentic RAG

Retrieval where the agent decides when, what and where to search, rewrites queries, follows multi-hop chains and checks whether what it found answers the question, with a cap on the loop.

Learn more: [Agentic RAG](agentic-ai-guide.html#memory:2.1)

### Approximate nearest neighbour (ANN) search

Finding the vectors closest to a query vector quickly by searching an index instead of comparing against every vector. It trades a little recall for large speedups; HNSW and IVF are common index types.

Learn more: [Vector databases for agents: pgvector, Qdrant, Milvus and OpenSearch](agentic-ai-guide.html#memory:2.4)

### BM25

A classic keyword ranking function that scores documents by how often query terms appear, adjusted for term rarity and document length. Strong for exact identifiers like error codes and table names.

Learn more: [Hybrid search, reranking and evaluation of retrieval](agentic-ai-guide.html#memory:2.2)

### Checkpoint

A saved snapshot of an agent's state after a step, keyed by thread. Any worker can resume from it after a crash or an approval, which is why tools must be idempotent.

Learn more: [Short-term memory and conversation state](agentic-ai-guide.html#memory:0.2)

### Chunking

Splitting documents into pieces small enough to embed and retrieve. Good chunks follow the document's structure and carry context such as the title and heading path.

Learn more: [RAG fundamentals for agents](agentic-ai-guide.html#memory:2.0)

### ColBERT

A late-interaction retrieval model that keeps one vector per token and scores documents by matching query tokens to document tokens. More precise than one vector per chunk, at higher storage cost.

Learn more: [Hybrid search, reranking and evaluation of retrieval](agentic-ai-guide.html#memory:2.2)

### Compaction

Replacing older parts of a long conversation with a summary that keeps the goal, decisions, open questions and recent turns, so the agent can keep working without overflowing the context window.

Learn more: [Context window management: compaction, summarisation and caching](agentic-ai-guide.html#memory:0.1)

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

### Episodic memory

Long-term memory of specific past events, such as "last Tuesday's backfill failed because the partition was missing". Useful for learning from earlier runs.

Learn more: [Long-term memory: semantic, episodic and procedural](agentic-ai-guide.html#memory:1.0)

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

### Long-term memory

Information an agent keeps across sessions, such as user preferences, facts and lessons, stored outside the model and recalled when relevant. Usually split into semantic, episodic and procedural memory.

Learn more: [Long-term memory: semantic, episodic and procedural](agentic-ai-guide.html#memory:1.0)

### Lost in the middle

The finding that models use information at the start and end of a long context more reliably than information in the middle. Put key material at the edges and the question after the documents.

Learn more: [Context engineering](agentic-ai-guide.html#memory:0.0)

### Mem0

An open-source memory layer for agents that extracts facts from conversations, decides whether to add, update or delete memories, and recalls them by similarity. Also offered as a hosted platform.

Learn more: [Memory systems in practice](agentic-ai-guide.html#memory:1.1)

### Memory consolidation

Merging new information into existing memories: add, update, delete or do nothing, so the store holds one current version of each fact instead of contradictions.

Learn more: [Long-term memory: semantic, episodic and procedural](agentic-ai-guide.html#memory:1.0)

### Memory tool

A tool that lets the model read and write its own memory files. Claude's memory tool (`memory_20250818`) issues file commands under `/memories` that your code executes, so you must validate every path.

Learn more: [Memory systems in practice](agentic-ai-guide.html#memory:1.1)

### pgvector

The PostgreSQL extension that adds vector column types and HNSW and IVFFlat indexes, so embeddings sit next to the rows they describe and filters are plain SQL. The usual first choice on-prem.

Learn more: [Vector databases for agents: pgvector, Qdrant, Milvus and OpenSearch](agentic-ai-guide.html#memory:2.4)

### Procedural memory

Long-term memory of how to do things: rules, preferences and behaviour, often stored as updated instructions or skills.

Learn more: [Long-term memory: semantic, episodic and procedural](agentic-ai-guide.html#memory:1.0)

### Prompt caching

Reusing the processed state of an identical prompt prefix across requests, at a fraction of the input price and with lower latency. Put stable content (system prompt, tools) first and never put timestamps in the prefix.

Learn more: [Context window management: compaction, summarisation and caching](agentic-ai-guide.html#memory:0.1)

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

### Short-term memory

What an agent knows within one conversation or run: the message history and working state, saved per thread with checkpoints.

Learn more: [Short-term memory and conversation state](agentic-ai-guide.html#memory:0.2)

### Thread

One conversation or run, identified by a thread id, under which all checkpoints and history are saved. Resuming a thread restores its state.

Learn more: [Short-term memory and conversation state](agentic-ai-guide.html#memory:0.2)

### Tool result clearing

Removing old, bulky tool outputs from the history once they have been used, keeping a short note in their place. Usually the cheapest way to slow context growth.

Learn more: [Context window management: compaction, summarisation and caching](agentic-ai-guide.html#memory:0.1)

### Vector database

A database built to store embeddings and run fast similarity search with filters. On-prem choices include pgvector inside PostgreSQL, Qdrant, Milvus and OpenSearch.

Learn more: [Vector databases for agents: pgvector, Qdrant, Milvus and OpenSearch](agentic-ai-guide.html#memory:2.4)
