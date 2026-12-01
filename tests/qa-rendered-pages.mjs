import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { getViteConfig } from 'astro/config';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';

// 使用 Astro 自带的 Vite 编译页面。middlewareMode 允许在没有监听端口时运行。
export async function createTestVite(t) {
  const fromAstro = createRequire(import.meta.resolve('astro'));
  const { createServer } = await import(pathToFileURL(fromAstro.resolve('vite')));
  const config = await getViteConfig({
    configFile: false,
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  }, { logLevel: 'error' })({ command: 'serve', mode: 'test' });
  const vite = await createServer(config);
  t.after(() => vite.close());
  return vite;
}

export async function createPageRenderer(t, base) {
  const vite = await createTestVite(t);
  const container = await AstroContainer.create({
    manifest: { middleware: () => vite.ssrLoadModule('/src/middleware.ts') },
  });
  const { default: react } = await vite.ssrLoadModule('@astrojs/react/server.js');
  container.addServerRenderer({ name: '@astrojs/react', renderer: react });
  container.addClientRenderer({ name: '@astrojs/react', entrypoint: '@astrojs/react/client.js' });

  return async function render(file, pathname, cookie) {
    const { default: page } = await vite.ssrLoadModule(`/src/pages/${file}.astro`);
    const request = new Request(new URL(pathname, base), { headers: { cookie } });
    return container.renderToResponse(page, { request });
  };
}

export async function checkRenderedPages(t, fixture) {
  const render = await createPageRenderer(t, fixture.base);
  const account = fixture.createUser();
  const login = await fixture.request(new URL('/api/auth/login', fixture.base), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(account),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];

  await t.test('普通账号访问 /admin/banks 返回跳转首页的响应', async () => {
    const response = await render('admin/banks', '/admin/banks', cookie);
    assert.equal(response.status, 302);
    assert.equal(new URL(response.headers.get('location'), fixture.base).pathname, '/');
  });

  await t.test('首页和我的展示同题两次作答，主导航包含首页链接', async () => {
    for (const answer of [['A'], ['B']]) {
      const result = await fixture.request(new URL('/api/attempts', fixture.base), {
        method: 'POST', headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ questionId: 'ac-single-081', answer }),
      });
      assert.equal(result.status, 200);
    }
    const home = await render('index', '/', cookie);
    const me = await render('me', '/me', cookie);
    assert.equal(home.status, 200);
    assert.equal(me.status, 200);
    const homeHtml = await home.text();
    const meHtml = await me.text();
    const cards = homeHtml.match(/<article\b[^>]*>[\s\S]*?<\/article>/g) ?? [];
    const subject = cards.find(card => card.includes('自动控制原理'));
    assert.ok(subject);
    assert.match(subject, /累计作答\s*2\s*次/);
    assert.match(meHtml, />自动控制原理<\/p>\s*<dl\b[^>]*>(?:(?!<\/dl>)[\s\S])*?<dd\b[^>]*>2<\/dd>\s*<dt\b[^>]*>累计作答次数<\/dt>/);
    for (const html of [homeHtml, meHtml]) {
      const nav = html.match(/<nav\b[^>]*aria-label="主导航"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
      assert.ok(nav);
      assert.match(nav, /<a\b[^>]*href="\/"[^>]*>\s*首页\s*<\/a>/);
    }
  });
}
