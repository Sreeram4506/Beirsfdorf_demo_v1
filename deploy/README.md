# Private version

Employees sign in with Microsoft, ask questions, and get answers from SharePoint files they can already open. The models, the search index and the app all run on the company's own server.

**Status:** tested against a simulated Microsoft 365 and simulated models. It has not yet run against a real tenant, a real vLLM server or in Docker.

## How it works

1. Every few minutes the sync reads new and changed files from the chosen SharePoint sites. It keeps their text and search vectors in MongoDB, not the files.
2. Someone asks a question. The app finds passages by words and by meaning.
3. It asks SharePoint, as that person, which of those files they can open. Everything else is dropped before any model sees it.
4. The reranker orders what is left and the language model writes an answer with sources.

## What IT needs to set up

**Entra ID app registration**
- Redirect address (web): `https://<app host>/auth/callback`
- An app role with the value `Repoans.User`, assigned to the people or groups who may use the app
- Microsoft Graph `Sites.Selected`, both **delegated** (for people) and **application** (for the sync), with admin consent
- Read access for the app on each chosen site
- A client secret

**Server**
- Docker with Compose, and an NVIDIA GPU with the container toolkit
- GPU memory: the defaults need roughly 60 to 80 GB. Estimate only; measure it during the pilot.
- A TLS certificate for the app's address
- Outgoing access only to `login.microsoftonline.com`, `graph.microsoft.com` and the company's `*.sharepoint.com`. Enforce this in the firewall: Docker closes off the models and database, but not the app.

## Start it

1. Copy `private.env.example` to `private.env` and fill it in.
2. Create `secrets/entra_client_secret`, `secrets/mongodb_password` and `secrets/mongodb_uri`. The last one is `mongodb://repoans:<password>@database:27017/?authSource=admin`. The app runs as user 1000, which must be able to read its two files.
3. Put `tls.crt` and `tls.key` in `certificates/`.
4. Download the models once, on a machine that may reach Hugging Face, into the `repoans-models` volume:
   `docker volume create repoans-models`, then for each model
   `docker run --rm -v repoans-models:/root/.cache/huggingface --entrypoint hf vllm/vllm-openai:v0.32.0 download <model>`
5. Run `APP_HOST=<app host> docker compose up -d --build` in this folder.

The log says "SharePoint sync finished" when files are ready. The first sync of a large archive can take hours.

To compare models, set `LLM_MODEL` and start again. `LLM_THINKING=on` in `private.env` lets Qwen3 reason before it answers, which is slower.

## Audit log

One line of JSON per action on standard output: time, Entra user id, action and document ids. It never has questions, answers, file names or text.

## Limits

- Run one copy of the app. Sign-ins and vectors are in its memory, and a restart signs everyone out.
- Search compares every vector, which suits up to about 100,000 passages. Beyond that it needs a vector database.
- File names in Library are checked again every 5 minutes. Searches, answers and opened files are checked every time. Checking a library of many thousands of files makes Library slow to open.
- Each kind of search looks at its best 300 passages. Someone who can open very few files may miss one that ranks below that.
- SharePoint lists, old `.doc`, `.xls` and `.ppt` files, TIFF files and pictures inside Office files are not read.
- Files over 200 MB can only be found in Library by name.
