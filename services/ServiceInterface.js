const fs = require("node:fs/promises");
const path = require("node:path");

const env = require("../env");
const LoggedEntity = require("../lib/LoggedEntity");
const PostSyncer = require("./PostSyncer");

const VIEWS_PATH = path.join(__dirname, "../views");

// Number of posts shown on the home page before linking to the archive
const HOME_POST_LIMIT = 5;

// A post's url slug is its markdown filename without the extension
// (views/posts/hello.md -> /writing/hello).
const SLUG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

class ServiceInterface extends LoggedEntity {
    #db_interface;
    #post_syncer;

    constructor(db_interface) {
        super("service-interface");
        this.#db_interface = db_interface;
        this.#post_syncer = new PostSyncer(db_interface);
    }

    _escape_html(text) {
        return String(text)
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            .replaceAll("'", "&#39;");
    }

    /**
     * Format a date as "8 December 2026", or as "8 December" where the
     * year is already given by a heading.
     */
    _format_date(ts_unix_sec, { with_year = true } = {}) {
        const options = { month: "long", day: "numeric", timeZone: "UTC" };
        if (with_year) options.year = "numeric";

        return new Date(ts_unix_sec * 1000)
            .toLocaleDateString("en-GB", options);
    }

    /**
     * Fill {{PLACEHOLDER}} tags in a template in a single pass. Values are
     * inserted verbatim (no `$` replacement patterns), and placeholders that
     * appear inside inserted values are left alone.
     */
    _fill(template, values) {
        return template.replace(
            /\{\{([A-Z_]+)\}\}/g,
            (match, key) => (key in values ? String(values[key]) : match)
        );
    }

    async _read_view(view_filename) {
        return await fs.readFile(
            path.join(VIEWS_PATH, view_filename),
            { encoding: 'utf8' }
        );
    }

    /**
     * Wrap a page fragment (views/<view>) in the shared site layout.
     *
     * @param {String} view - fragment filename in views/
     * @param {Object} values - placeholder values for the fragment
     * @param {String} title - page title (omit for the bare site name)
     * @param {String} description - meta description
     * @param {String} url_path - path of this page, for the canonical url
     * @param {String} og_type - Open Graph type ("website" or "article")
     * @param {String} nav - which nav item is current ("home", "writing")
     * @param {Boolean} nav_exact - true if this page *is* the nav target
     * @param {String} extra_head - extra html for <head>
     *
     * @returns {String|null} the page html, or null if a view failed to load
     */
    async _render_page({
        view,
        values = {},
        title = null,
        description = env.site.description,
        url_path = "/",
        og_type = "website",
        nav = null,
        nav_exact = true,
        extra_head = ""
    } = {}) {
        let layout;
        let fragment;
        try {
            layout = await this._read_view("layout.html");
            fragment = await this._read_view(view);
        } catch (err) {
            this.logger.error(`Failed to load view ${view}: ${err}`);
            return null;
        }

        const site_name = this._escape_html(env.site.name);
        const og_title = title ? this._escape_html(title) : site_name;
        const current = nav_exact
            ? ' aria-current="page"'
            : ' aria-current="true"';

        return this._fill(layout, {
            PAGE_TITLE: title ? `${og_title}, ${site_name}` : site_name,
            OG_TITLE: og_title,
            META_DESC: this._escape_html(description),
            CANONICAL_URL: this._escape_html(`${env.site.url}${url_path}`),
            OG_TYPE: og_type,
            SITE_NAME: site_name,
            OG_IMAGE: this._escape_html(`${env.site.url}/og.png`),
            NAV_HOME: nav === "home" ? current : "",
            NAV_WRITING: nav === "writing" ? current : "",
            EXTRA_HEAD: extra_head,
            MAIN: this._fill(fragment, values)
        });
    }

    _post_slug(post) {
        return path.basename(post.md_path, ".md");
    }

    _post_url(post) {
        return `/writing/${encodeURIComponent(this._post_slug(post))}`;
    }

    _build_post_item(post, with_year) {
        const title = this._escape_html(post.title);
        const iso_date = post.ts_readable.slice(0, 10);
        const date = this._format_date(post.ts_unix_sec, { with_year });

        let description = "";
        if (post.meta_description) {
            description =
                `<p>${this._escape_html(post.meta_description)}</p>`;
        }

        return `<li><a class="title" href="${this._post_url(post)}">` +
            `${title}</a>` +
            `<time datetime="${iso_date}">${date}</time>` +
            `${description}</li>`;
    }

    /**
     * Build the list of posts, newest first.
     *
     * @param {Array} posts - post metadata rows, newest first
     * @param {Boolean} group_by_year - split the list under year headings
     *                                  (dates then leave the year out)
     */
    _build_post_list(posts, { group_by_year } = {}) {
        if (posts.length === 0) {
            return `<p class="empty-note">Nothing published yet.</p>`;
        }

        if (!group_by_year) {
            const items = posts.map((p) => this._build_post_item(p, true));
            return `<ul class="posts">\n${items.join("\n")}\n</ul>`;
        }

        // Posts arrive newest first, so years are already in order
        const by_year = new Map();
        for (const post of posts) {
            const year = post.ts_readable.slice(0, 4);
            if (!by_year.has(year)) by_year.set(year, []);
            by_year.get(year).push(post);
        }

        return [...by_year.entries()].map(([year, year_posts]) => {
            const items = year_posts.map(
                (p) => this._build_post_item(p, false)
            );
            return `<h2 class="year">${year}</h2>\n` +
                `<ul class="posts">\n${items.join("\n")}\n</ul>`;
        }).join("\n");
    }

    async load_home() {
        const posts = this.#db_interface.posts.get_all_posts_meta().data;

        let all_writing_link = "";
        if (posts.length > HOME_POST_LIMIT) {
            all_writing_link =
                `<a class="more" href="/writing">All writing</a>`;
        }

        return await this._render_page({
            view: "index.html",
            url_path: "/",
            nav: "home",
            values: {
                POST_LIST: this._build_post_list(
                    posts.slice(0, HOME_POST_LIMIT)
                ),
                ALL_WRITING_LINK: all_writing_link
            }
        });
    }

    async load_writing() {
        const posts = this.#db_interface.posts.get_all_posts_meta().data;

        return await this._render_page({
            view: "writing.html",
            title: "Writing",
            description: "Essays and posts by Thomas Noel on machine " +
                "learning, engineering, and whatever else seems worth " +
                "writing down.",
            url_path: "/writing",
            nav: "writing",
            values: {
                POST_LIST: this._build_post_list(posts, {
                    group_by_year: true
                })
            }
        });
    }

    async load_misc() {
        return await this._render_page({
            view: "misc.html",
            title: "Misc",
            description: "Odds and ends from Thomas Noel — projects, " +
                "notes, and other miscellany.",
            url_path: "/misc"
        });
    }

    async load_not_found() {
        return await this._render_page({
            view: "404.html",
            title: "Page not found",
            description: "This page does not exist.",
            url_path: "/404"
        });
    }

    /**
     * Adjust stored post html for display. Done at request time (rather
     * than at transpile time) so that the html in the database still
     * round-trips cleanly back to markdown.
     */
    _prepare_post_html(html) {
        let prepared = html;

        // The page <h1> is the post title, so a markdown "# Heading" would
        // be a second h1. Shift every heading down one level in that case.
        if (/<h1[\s>]/.test(prepared)) {
            prepared = prepared.replace(
                /<(\/?)h([1-5])(?=[\s>])/g,
                (_, slash, level) => `<${slash}h${+level + 1}`
            );
        }

        // An image on its own line links to its full-size source, since
        // screenshots are rarely legible at column width.
        prepared = prepared.replace(
            /<p>(<img\b[^>]*?\bsrc="([^"]+)"[^>]*>)<\/p>/g,
            (_, img, src) =>
                `<p class="post-figure"><a href="${src}">${img}</a></p>`
        );

        // Don't make the reader download images they haven't scrolled to
        prepared = prepared.replace(
            /<img\b(?![^>]*\bloading=)/g,
            '<img loading="lazy" decoding="async"'
        );

        return prepared;
    }

    _build_categories(post_id) {
        const categories = this.#db_interface.posts
            .get_associated_categories(post_id).data;

        if (categories.length === 0) return "";

        const names = categories
            .map((c) => this._escape_html(c))
            .join(", ");

        return `<p>Filed under ${names}</p>`;
    }

    /**
     * Build the previous/next links for a post in a series. A post's
     * parent is the post before it; a post's children are what follow.
     */
    _build_series_nav(post) {
        const links = [];

        if (post.parent !== null && post.parent !== undefined) {
            const prev = this.#db_interface.posts.get_post_by_id(post.parent);
            if (prev.success) {
                links.push(
                    `<a rel="prev" href="${this._post_url(prev.data)}">` +
                    `<span class="rel">Previous in series</span> ` +
                    `<span class="title">` +
                    `${this._escape_html(prev.data.title)}</span></a>`
                );
            }
        }

        const children = this.#db_interface.posts.get_children_of(post.id);
        for (const next of children.data) {
            links.push(
                `<a rel="next" href="${this._post_url(next)}">` +
                `<span class="rel">Next in series</span> ` +
                `<span class="title">` +
                `${this._escape_html(next.title)}</span></a>`
            );
        }

        if (links.length === 0) return "";

        return `<nav class="series" aria-label="Series">` +
            `${links.join("")}</nav>`;
    }

    /**
     * Load the post with the given url slug.
     *
     * @returns {String|null} the page html, or null if there is no such post
     */
    async load_post(slug) {
        if (typeof slug !== "string" || !SLUG_PATTERN.test(slug)) {
            return null;
        }

        const md_path = path.join(PostSyncer.POST_PATH, `${slug}.md`);
        const res = this.#db_interface.posts.get_post_by_md_path(md_path);
        if (!res.success) return null;

        const post = res.data;
        const iso_date = post.ts_readable.slice(0, 10);
        const iso_updated = post.last_updated_readable.slice(0, 10);

        let updated = "";
        if (iso_updated !== iso_date) {
            updated = ` <span>Updated <time datetime="${iso_updated}">` +
                `${this._format_date(post.last_updated_unix_sec)}` +
                `</time></span>`;
        }

        // Only pay for the math stylesheet on posts that contain math
        let extra_head = "";
        if (post.content.includes('class="katex"')) {
            extra_head = `    <link rel="stylesheet" ` +
                `href="/vendor/katex/katex.min.css">`;
        }

        return await this._render_page({
            view: "post.html",
            title: post.title,
            description: post.meta_description,
            url_path: this._post_url(post),
            og_type: "article",
            nav: "writing",
            nav_exact: false,
            extra_head: extra_head,
            values: {
                POST_TITLE: this._escape_html(post.title),
                POST_DATE: this._format_date(post.ts_unix_sec),
                POST_ISO_DATE: iso_date,
                POST_UPDATED: updated,
                POST_HTML: this._prepare_post_html(post.content),
                POST_CATEGORIES: this._build_categories(post.id),
                POST_SERIES: this._build_series_nav(post)
            }
        });
    }

    /**
     * Get the url of the post with the given id (for redirecting the old
     * /posts?post_id=N urls).
     *
     * @returns {String|null} the url path, or null if there is no such post
     */
    get_post_url_by_id(post_id) {
        if (!Number.isInteger(post_id)) return null;

        const res = this.#db_interface.posts.get_post_by_id(post_id);
        return res.success ? this._post_url(res.data) : null;
    }

    /**
     * Build an Atom feed of every post, newest first.
     */
    load_feed() {
        const posts = this.#db_interface.posts.get_all_posts_meta().data;
        const esc = (s) => this._escape_html(s);

        const site_url = env.site.url;
        const feed_updated = posts.reduce(
            (latest, p) => (p.last_updated_readable > latest
                ? p.last_updated_readable
                : latest),
            "1970-01-01T00:00:00Z"
        );

        const entries = posts.map((p) => {
            const url = `${site_url}${this._post_url(p)}`;
            return [
                `  <entry>`,
                `    <title>${esc(p.title)}</title>`,
                `    <link rel="alternate" type="text/html" ` +
                    `href="${esc(url)}"/>`,
                `    <id>${esc(url)}</id>`,
                `    <published>${p.ts_readable}</published>`,
                `    <updated>${p.last_updated_readable}</updated>`,
                `    <summary>${esc(p.meta_description)}</summary>`,
                `  </entry>`
            ].join("\n");
        });

        return [
            `<?xml version="1.0" encoding="UTF-8"?>`,
            `<feed xmlns="http://www.w3.org/2005/Atom">`,
            `  <title>${esc(env.site.name)}</title>`,
            `  <subtitle>${esc(env.site.description)}</subtitle>`,
            `  <link rel="alternate" type="text/html" ` +
                `href="${esc(site_url)}/"/>`,
            `  <link rel="self" type="application/atom+xml" ` +
                `href="${esc(site_url)}/feed.xml"/>`,
            `  <id>${esc(site_url)}/</id>`,
            `  <updated>${feed_updated}</updated>`,
            `  <author><name>${esc(env.site.name)}</name></author>`,
            ...entries,
            `</feed>`,
            ``
        ].join("\n");
    }

    async load_asset(asset_path) {
        let asset = null;
        try {
            asset = await fs.readFile(asset_path);
        } catch (err) {
            this.logger.error(`Failed to load asset: ${err}`);
        }

        return asset;
    }

    /**
     * Synchronize posts currently in database with the posts present in
     * views/posts.
     */
    async synchronize_posts() {
        await this.#post_syncer.synchronize_posts();
    }
}

module.exports = ServiceInterface;
