# Repoans

Ask questions about clinical files and check each answer against its source.
Upload folders, browse them, and read the cited passage beside the answer.

## Start

Needs Node 24 or later.

    npm install
    npm start

Open http://localhost:4180. The first start downloads MongoDB (about 85 MB).

`sample-files.zip` holds fictional files to try.

## Settings

Copy `.env.example` to `.env`.

- `OPENAI_API_KEY` turns on written answers in Ask. Without it, Ask shows matching passages.
- `OPENAI_BASE_URL` and `OPENAI_MODEL` point the app at a local model instead, such as Ollama.
- `MONGODB_URI` uses MongoDB Atlas or your own server. Without it, data is kept in `data/mongodb`.

## Limits

- One user on one computer. There is no sign-in, so do not expose it to a network.
- Reads PDF, Word, PowerPoint, Excel, OpenDocument, RTF and text files. Scans and old `.doc`, `.xls` and `.ppt` files are stored, but only their names are searchable.
- Uploading a file to the same path replaces the earlier version.

## Test

    npm test
