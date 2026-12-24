const fs = require("node:fs");
const path = require("node:path");
const LoggedEntity = require("../lib/LoggedEntity");

const PUBLIC_PATH = path.resolve(__dirname, "../views/public");

// Third-party assets served straight out of node_modules, so that the site
// doesn't depend on a CDN. Only files matching `include` are exposed.
const VENDOR_MOUNTS = [
    {
        url_prefix: "/vendor/katex",
        dir: path.resolve(__dirname, "../node_modules/katex/dist"),
        include: /^(katex\.min\.css|fonts\/[^/]+\.woff2)$/
    }
];

const CONTENT_TYPES = {
    'jpg': "image/jpeg",
    'jpeg': "image/jpeg",
    'png': "image/png",
    'webp': "image/webp",
    'gif': "image/gif",
    'html': "text/html; charset=UTF-8",
    'css': "text/css; charset=UTF-8",
    'svg': "image/svg+xml",
    'xml': "application/xml",
    'txt': "text/plain; charset=UTF-8",
    'ico': "image/x-icon",
    'woff2': "font/woff2"
};

const POST_URL_PREFIX = "/writing/";

class RequestRouter extends LoggedEntity {
    #services;

    constructor(services) {
        super("req-router");
        this.route_map = {
            "/": this.serve_home.bind(this),
            "/writing": this.serve_writing.bind(this),
            "/misc": this.serve_misc.bind(this),
            "/posts": this.redirect_legacy_post.bind(this),
            "/feed.xml": this.serve_feed.bind(this),
            "/test": this.test_route.bind(this)
        };
        this.#services = services;

        // Maps a url path to the absolute path of the file it serves. Built
        // once at startup, so a request can only ever reach a file that was
        // found on disk here; request paths are never joined onto a
        // directory.
        this.asset_map = {};

        try {
            this._mount_assets("", PUBLIC_PATH);
        } catch (err) {
            this.logger.error(
                `Encountered a problem while trying to ` +
                `read ${PUBLIC_PATH}: ${err}`
            );
            // Will induce a graceful server cleanup
            process.kill(process.pid, 'SIGTERM');
        }

        for (const mount of VENDOR_MOUNTS) {
            try {
                this._mount_assets(mount.url_prefix, mount.dir, mount.include);
            } catch (err) {
                this.logger.warn(
                    `Couldn't mount ${mount.url_prefix} from ` +
                    `${mount.dir}: ${err}`
                );
            }
        }
    }

    /**
     * Register every file under `dir` (recursively) in the asset map.
     *
     * @param {String} url_prefix - url path that `dir` is served under
     * @param {String} dir - absolute path of the directory to expose
     * @param {RegExp} include - if given, only files whose path relative to
     *     `dir` matches are exposed
     */
    _mount_assets(url_prefix, dir, include = null) {
        const entries = fs.readdirSync(
            dir,
            { withFileTypes: true, recursive: true }
        );

        for (const entry of entries) {
            if (!entry.isFile()) continue;

            // Dirent.parentPath replaced Dirent.path in newer Node versions
            const abs_path = path.join(
                entry.parentPath ?? entry.path,
                entry.name
            );
            const rel_path = path.relative(dir, abs_path)
                .split(path.sep).join("/");

            if (include !== null && !include.test(rel_path)) continue;
            if (this._get_asset_content_type(rel_path) === null) continue;

            this.asset_map[`${url_prefix}/${rel_path}`] = abs_path;
        }
    }

    _html_response(status, status_message, content) {
        return {
            status: status,
            status_message: status_message,
            headers: {
                'Content-Type': 'text/html; charset=UTF-8'
            },
            content: content
        };
    }

    _server_error() {
        return this._html_response(
            500,
            'Internal Server Error',
            '500: Internal Server Error'
        );
    }

    /**
     * Respond with a rendered page, or a 500 if the page failed to render.
     */
    _page_response(page_html, status = 200, status_message = 'OK') {
        if (page_html === null) return this._server_error();

        return this._html_response(status, status_message, page_html);
    }

    async _not_found(req_obj) {
        const page_html = await this.#services.load_not_found();

        // Fall back to plain text if even the 404 page can't be rendered
        if (page_html === null) {
            return this._html_response(404, 'Not Found', '404: Not Found');
        }

        return this._html_response(404, 'Not Found', page_html);
    }

    _redirect(location) {
        return {
            status: 301,
            status_message: 'Moved Permanently',
            headers: {
                'Location': location,
                'Content-Type': 'text/plain; charset=UTF-8'
            },
            content: `Moved to ${location}\n`
        };
    }

    /**
     * Decode a request path and strip any trailing slash, so that
     * "/writing/" and "/writing" are the same page.
     */
    _normalize_path(raw_path) {
        let normalized;
        try {
            normalized = decodeURIComponent(raw_path);
        } catch (err) {
            // Malformed percent-encoding; won't match any route
            return raw_path;
        }

        if (normalized.length > 1) {
            normalized = normalized.replace(/\/+$/, "") || "/";
        }

        return normalized;
    }

    /**
     * Routes request to appropriate service.
     *
     * req_obj contains:
     *     - path
     *     - params (query parameters)
     *     - method
     *     - headers
     *     - body
     */
    async route(req_obj) {
        this.logger.info(
            `Received ${req_obj.method} request at ${req_obj.path}`
        );

        const req_path = this._normalize_path(req_obj.path);

        if (Object.hasOwn(this.route_map, req_path)) {
            return await this.route_map[req_path](req_obj);
        }

        if (Object.hasOwn(this.asset_map, req_path)) {
            return await this.serve_asset(req_path);
        }

        if (req_path.startsWith(POST_URL_PREFIX)) {
            return await this.serve_post(
                req_obj,
                req_path.slice(POST_URL_PREFIX.length)
            );
        }

        this.logger.error(`${req_obj.path} is an invalid route`);
        return await this._not_found(req_obj);
    }

    async serve_home(req_obj) {
        return this._page_response(await this.#services.load_home());
    }

    async serve_writing(req_obj) {
        return this._page_response(await this.#services.load_writing());
    }

    async serve_misc(req_obj) {
        return this._page_response(await this.#services.load_misc());
    }

    /**
     * Serve the post at /writing/<slug>.
     */
    async serve_post(req_obj, slug) {
        const post_html = await this.#services.load_post(slug);

        if (post_html === null) {
            this.logger.error(`No post found for ${req_obj.path}`);
            return await this._not_found(req_obj);
        }

        return this._page_response(post_html);
    }

    /**
     * Posts used to live at /posts?post_id=N. Send those urls to the
     * post's permanent address.
     */
    async redirect_legacy_post(req_obj) {
        const post_id = Number(req_obj.params.post_id);
        const location = this.#services.get_post_url_by_id(post_id);

        if (location === null) return await this._not_found(req_obj);

        return this._redirect(location);
    }

    async serve_feed(req_obj) {
        return {
            status: 200,
            status_message: 'OK',
            headers: {
                'Content-Type': 'application/atom+xml; charset=UTF-8'
            },
            content: this.#services.load_feed()
        };
    }

    _get_asset_content_type(asset_path) {
        const extension = asset_path.split(".").pop().toLowerCase();

        return CONTENT_TYPES[extension] ?? null;
    }

    /**
     * Serve a static file. `url_path` must be a key of the asset map.
     */
    async serve_asset(url_path) {
        const asset_path = this.asset_map[url_path];
        const asset = await this.#services.load_asset(asset_path);

        // If something went wrong while trying to load the asset, server error.
        if (asset === null) return this._server_error();

        return {
            status: 200,
            status_message: 'OK',
            headers: {
                'Content-Type': this._get_asset_content_type(asset_path)
            },
            content: asset
        };
    }

    test_route(req_obj) {
        this.logger.info(`Received a test ${req_obj.method} request:`);
        this.logger.info(`    with headers: ${
            Object.entries(req_obj.headers).map((p) => `[${p[0]},${p[1]}]`)
        }`);
        if (req_obj.body) {
            this.logger.info(`    with body: ${req_obj.body}`);
        }
        if (Object.keys(req_obj.params).length > 0) {
            this.logger.info(`    with query parameters: ${
                Object.entries(req_obj.params).map((p) => `[${p[0]},${p[1]}]`)
            }`);
        }

        return {
            status: 200,
            status_message: 'OK',
            headers: {
                'Content-Type': 'text/plain'
            },
            content: 'ACK from tblg\n'
        };
    }
}

module.exports = RequestRouter;
