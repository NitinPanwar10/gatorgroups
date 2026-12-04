import { describe, expect, it } from 'vitest';
import { makeApp, makeCourse, signUp, useTestDb } from './helpers.js';

useTestDb();

describe('courses', () => {
  it('normalises course codes and rejects bad or duplicate ones', async () => {
    const { app } = makeApp();
    const me = await signUp(app);

    const created = await me.post('/api/courses', { code: 'cop 5536', title: 'Advanced Data Structures' });
    expect(created.status).toBe(201);
    expect(created.body.course).toMatchObject({ code: 'COP5536', displayCode: 'COP 5536' });

    expect((await me.post('/api/courses', { code: 'COP-5536', title: 'Again' })).status).toBe(409);
    expect((await me.post('/api/courses', { code: 'hello', title: 'Not a course' })).status).toBe(400);
  });

  it('searches by code prefix or title words, and the code in the URL is forgiving', async () => {
    const { app } = makeApp();
    const me = await signUp(app);
    await makeCourse('COP5536', 'Advanced Data Structures');
    await makeCourse('COP3530', 'Data Structures and Algorithms');
    await makeCourse('MAC2311', 'Analytic Geometry and Calculus 1');

    const byCode = await me.get('/api/courses?q=cop 55');
    expect(byCode.body.courses.map((c: { code: string }) => c.code)).toEqual(['COP5536']);

    const byTitle = await me.get('/api/courses?q=data structures');
    expect(byTitle.body.courses).toHaveLength(2);

    const weird = await me.get('/api/courses?q=' + encodeURIComponent('(.*'));
    expect(weird.status).toBe(200); // regex characters are escaped

    expect((await me.get('/api/courses/cop-5536')).body.course.code).toBe('COP5536');
    expect((await me.get('/api/courses/XYZ0000')).status).toBe(404);
  });

  it('drops cached search results when a course is added', async () => {
    const { app } = makeApp();
    const me = await signUp(app);
    expect((await me.get('/api/courses?q=cap')).body.courses).toHaveLength(0); // now cached
    await me.post('/api/courses', { code: 'CAP6610', title: 'Machine Learning' });
    expect((await me.get('/api/courses?q=cap')).body.courses).toHaveLength(1);
  });

  it('enrolls and unenrolls, and the course page reflects it', async () => {
    const { app } = makeApp();
    const me = await signUp(app);
    await makeCourse();

    expect((await me.get('/api/courses/COP5536')).body).toMatchObject({ enrolled: false, stats: { students: 0 } });
    await me.post('/api/courses/COP5536/enroll');
    await me.post('/api/courses/COP5536/enroll'); // idempotent
    expect((await me.get('/api/courses/COP5536')).body).toMatchObject({ enrolled: true, stats: { students: 1 } });

    const dash = await me.get('/api/me/dashboard');
    expect(dash.body.courses.map((c: { code: string }) => c.code)).toEqual(['COP5536']);

    await me.del('/api/courses/COP5536/enroll');
    expect((await me.get('/api/courses/COP5536')).body.enrolled).toBe(false);
  });
});
