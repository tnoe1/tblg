require('dotenv').config()
const env = process.env;

const port = env.TBLG_PORT;

// The public origin of the site, used to build absolute urls for canonical
// links, Open Graph tags and the feed. Set TBLG_SITE_URL in production
// (e.g. "https://example.com"); defaults to the local dev server.
const site_url = (env.TBLG_SITE_URL || `http://127.0.0.1:${port}`)
    .replace(/\/+$/, '');

module.exports = {
    app: {
        port: port
    },
    site: {
        url: site_url,
        name: "Thomas Noel",
        description: "I'm a Machine Learning Engineer living in Oregon. " +
            "I currently work at Nova Dynamics with a world-class team " +
            "to develop the next generation of urban service robots."
    }
};
