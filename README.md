# tblg

A basic blog platform.

## Overview

tblg is a personal blogging platform.

## Features

- Easy migrations
- Lightweight sqlite db using `better-sqlite3`

Will have
- Create and publish blog posts
- View a list of all posts
- Read individual posts
- Edit and delete existing posts

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (v18 or higher)

### Installation

```bash
git clone https://github.com/tnoe1/tblg.git
cd tblg
npm install
```

### Running the App

```bash
node index.js
```

### Configuration

Set these in `.env`:

- `TBLG_PORT` — the port the server listens on.
- `TBLG_SITE_URL` — the public origin of the site (e.g.
  `https://example.com`). Used for canonical links, Open Graph tags and
  the Atom feed at `/feed.xml`. Defaults to `http://127.0.0.1:<TBLG_PORT>`.

## Creating a New Blog Post

1. Write the post as a `.md` file in `views/posts`. The filename is the
   post's permanent URL: `views/posts/my-post.md` is served at
   `/writing/my-post`, so pick it with care and don't rename it after
   publishing.
2. Restart/rebuild the server — this auto-ingests the post.
3. Copy the markdown content and paste it into Substack, checking that the formatting looks right.
4. In Substack, set the canonical URL to the post's URL on this blog (prevents an SEO penalty for duplicate content).
5. Publish on Substack.

## Contributing

Pull requests are welcome. For major changes, please open an issue first to discuss what you would like to change.

## License

[ISC](LICENSE)
