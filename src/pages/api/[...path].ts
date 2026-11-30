/**
 * 唯一 API 入口（ARCHITECTURE 1.1 约束 B / R1）。
 *
 * 红线：
 *  1) 必须 export const prerender = false，否则 Astro 会尝试静态预渲染。
 *  2) 把 Astro 的 Request 原样交给 Hono，直接返回其 Response（不要自己拼 body）。
 *  3) 不新增 src/pages/api/** 下的其它文件。
 */
import type { APIRoute } from 'astro';
import { getApp } from '../../server/app.ts';

export const prerender = false;

export const ALL: APIRoute = ({ request }) => getApp().fetch(request);
