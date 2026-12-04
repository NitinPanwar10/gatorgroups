import { describe, expect, it } from 'vitest';
import { makeApp, makeCourse, signUp, useTestDb } from './helpers.js';

useTestDb();

const url = '/api/courses/COP5536/textbooks';
const book = (extra: object = {}) => ({
  title: 'Fundamentals of Data Structures in C++',
  author: 'Horowitz, Sahni, Mehta',
  isbn: '978-0-929306-37-0',
  condition: 'good',
  listingType: 'sell',
  price: 35,
  ...extra,
});

describe('textbooks', () => {
  it('creates listings, cleans the ISBN, and shows the seller contact', async () => {
    const { app } = makeApp();
    const seller = await signUp(app, 'Seller');
    await makeCourse();

    const res = await seller.post(url, book());
    expect(res.status).toBe(201);
    expect(res.body.textbook).toMatchObject({
      isbn: '9780929306370',
      price: 35,
      status: 'available',
      isMine: true,
      seller: { name: 'Seller', email: seller.user.email },
    });
  });

  it('forces the price to 0 for free and lend listings, and validates fields', async () => {
    const { app } = makeApp();
    const seller = await signUp(app);
    await makeCourse();

    expect((await seller.post(url, book({ listingType: 'free', price: 50 }))).body.textbook.price).toBe(0);
    expect((await seller.post(url, book({ listingType: 'lend', price: 50 }))).body.textbook.price).toBe(0);

    const bad = await seller.post(url, book({ isbn: '12345', condition: 'destroyed' }));
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.details).sort()).toEqual(['condition', 'isbn']);
  });

  it('lets only the seller mark a listing gone or delete it, and filters by status', async () => {
    const { app } = makeApp();
    const seller = await signUp(app);
    const buyer = await signUp(app);
    await makeCourse();
    const { body } = await seller.post(url, book());
    const id = body.textbook.id;

    expect((await buyer.patch(`/api/textbooks/${id}`, { status: 'gone' })).status).toBe(403);
    expect((await seller.patch(`/api/textbooks/${id}`, { status: 'gone' })).body.textbook.status).toBe('gone');

    expect((await buyer.get(url)).body.textbooks).toHaveLength(0);
    expect((await buyer.get(`${url}?status=all`)).body.textbooks).toHaveLength(1);

    expect((await buyer.del(`/api/textbooks/${id}`)).status).toBe(403);
    expect((await seller.del(`/api/textbooks/${id}`)).status).toBe(204);
  });
});
