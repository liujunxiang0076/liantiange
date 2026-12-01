import { defineMiddleware } from 'astro:middleware';
import { getPageUser, isAdmin, loginUrlFor } from './server/lib/page-auth.ts';

export const onRequest = defineMiddleware((context, next) => {
  if (context.url.pathname === '/admin' || context.url.pathname.startsWith('/admin/')) {
    const user = getPageUser(context.request);
    if (!user) return context.redirect(loginUrlFor(context.url));
    if (!isAdmin(user.email)) return context.redirect('/');
  }
  return next();
});
