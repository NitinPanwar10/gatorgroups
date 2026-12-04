import { describe, expect, it } from 'vitest';
import { makeApp, makeCourse, signUp, useTestDb } from './helpers.js';
import { professorKey } from '../src/routes/reviews.js';

useTestDb();

const review = (extra: object = {}) => ({
  professor: 'Dr. Jordan Rivera',
  semester: 'Fall 2026',
  rating: 4,
  difficulty: 5,
  workloadHours: 10,
  wouldTakeAgain: true,
  comment: 'Tough but fair.',
  ...extra,
});

const url = '/api/courses/COP5536/reviews';

describe('reviews', () => {
  it('normalises professor names', () => {
    expect(professorKey('Dr.  Jordan   Rivera')).toBe('jordan rivera');
    expect(professorKey('prof jordan rivera')).toBe('jordan rivera');
    expect(professorKey('Professor Jordan Rivera')).toBe('jordan rivera');
  });

  it('validates input', async () => {
    const { app } = makeApp();
    const me = await signUp(app);
    await makeCourse();
    const bad = await me.post(url, review({ rating: 7, semester: 'Autumn 26' }));
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.details).sort()).toEqual(['rating', 'semester']);
  });

  it('allows one review per student per professor, and keeps authors anonymous', async () => {
    const { app } = makeApp();
    const me = await signUp(app, 'Secret Name');
    const other = await signUp(app);
    await makeCourse();

    expect((await me.post(url, review())).status).toBe(201);
    expect((await me.post(url, review({ professor: 'jordan rivera' }))).status).toBe(409);
    expect((await me.post(url, review({ professor: 'Dr. Sam Patel' }))).status).toBe(201);

    const seen = await other.get(url);
    expect(seen.body.reviews).toHaveLength(2);
    const raw = JSON.stringify(seen.body);
    expect(raw).not.toContain('Secret Name');
    expect(raw).not.toContain(me.user.id);
    expect(seen.body.reviews.every((r: { isMine: boolean }) => r.isMine === false)).toBe(true);
  });

  it('computes the overall summary and a per-professor breakdown', async () => {
    const { app } = makeApp();
    const [a, b, c] = await Promise.all([signUp(app), signUp(app), signUp(app)]);
    await makeCourse();
    await a.post(url, review({ rating: 5, difficulty: 4, workloadHours: 8, wouldTakeAgain: true }));
    await b.post(url, review({ professor: 'jordan rivera', rating: 3, difficulty: 5, workloadHours: 12, wouldTakeAgain: false }));
    await c.post(url, review({ professor: 'Dr. Sam Patel', rating: 2, difficulty: 2, workloadHours: 4, wouldTakeAgain: false }));

    const { body } = await a.get(url);
    expect(body.summary.overall).toEqual({ count: 3, rating: 3.3, difficulty: 3.7, workloadHours: 8, wouldTakeAgainPct: 33 });
    expect(body.summary.professors).toHaveLength(2);
    expect(body.summary.professors[0]).toMatchObject({ name: 'Dr. Jordan Rivera', count: 2, rating: 4, wouldTakeAgainPct: 50 });

    const filtered = await a.get(`${url}?professor=${encodeURIComponent('Dr. Sam Patel')}`);
    expect(filtered.body.reviews).toHaveLength(1);
  });

  it('refreshes the cached summary after a new review', async () => {
    const { app } = makeApp();
    const [a, b] = await Promise.all([signUp(app), signUp(app)]);
    await makeCourse();
    await a.post(url, review({ rating: 5 }));
    expect((await a.get(url)).body.summary.overall.rating).toBe(5); // cached now
    await b.post(url, review({ rating: 1 }));
    expect((await a.get(url)).body.summary.overall.rating).toBe(3);
  });

  it('hides a review after enough unique reports', async () => {
    const { app } = makeApp();
    const author = await signUp(app);
    const reporters = await Promise.all([signUp(app), signUp(app), signUp(app)]);
    await makeCourse();
    const { body } = await author.post(url, review());
    const reportUrl = `/api/reviews/${body.review.id}/report`;

    expect((await author.post(reportUrl)).status).toBe(400); // can't report yourself
    await reporters[0]!.post(reportUrl);
    await reporters[0]!.post(reportUrl); // a second report from the same person doesn't count
    expect((await reporters[1]!.post(reportUrl)).body.hidden).toBe(false);
    expect((await reporters[2]!.post(reportUrl)).body.hidden).toBe(true);

    const after = await author.get(url);
    expect(after.body.reviews).toHaveLength(0);
    expect(after.body.summary.overall).toBeNull();
  });

  it('lets only the author delete a review', async () => {
    const { app } = makeApp();
    const author = await signUp(app);
    const other = await signUp(app);
    await makeCourse();
    const { body } = await author.post(url, review());

    expect((await other.del(`/api/reviews/${body.review.id}`)).status).toBe(403);
    expect((await author.del(`/api/reviews/${body.review.id}`)).status).toBe(204);
    expect((await author.get(url)).body.summary.overall).toBeNull();
  });
});
