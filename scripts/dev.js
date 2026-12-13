/**
 * npm run dev — the playground at http://localhost:3000/
 *
 * Bundles demo/demo.ts against the live source on every request and serves
 * demo/ (index.html, theme.css) plus src/style.css.
 */

const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const www = path.join(root, '.dev');

const main = async function () {
    fs.mkdirSync(www, { recursive: true });
    for (const f of ['index.html', 'theme.css']) {
        fs.copyFileSync(path.join(root, 'demo', f), path.join(www, f));
    }
    fs.copyFileSync(path.join(root, 'src', 'style.css'), path.join(www, 'style.css'));

    const ctx = await esbuild.context({
        entryPoints: [path.join(root, 'demo', 'demo.ts')],
        bundle: true,
        format: 'iife',
        target: 'es2020',
        outfile: path.join(www, 'demo.js'),
        conditions: ['development'],
        alias: { '@lemonadejs/charts': path.join(root, 'src', 'index.ts') },
        define: { __DEV__: 'true' },
        sourcemap: true,
    });
    await ctx.watch();
    // keep the served stylesheet in step with the source
    fs.watchFile(path.join(root, 'src', 'style.css'), { interval: 300 }, () =>
        fs.copyFileSync(path.join(root, 'src', 'style.css'), path.join(www, 'style.css')));
    const server = await ctx.serve({ servedir: www, port: 3000 });
    console.log('charts playground: http://localhost:' + server.port + '/');
};

main().catch(function (e) {
    console.error(e);
    process.exit(1);
});
