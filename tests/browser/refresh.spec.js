import {test, expect} from '@playwright/test';
import {demoData, nextDays} from '../../web/src/backend.js';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'apikey, authorization, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS'
};
const config = {supabaseUrl:'https://mock.supabase.co', publishableKey:'sb_publishable_test'};

async function mockShop(page, handlers = {}) {
  const data = demoData();
  const tables = {
    availability: data.availability, closed_days: [],
    weekly_hours: data.hours.map(row => ({...row, capacity:4})),
    shop_settings: [{...data.settings, announcement:'  '}],
    admin_list_bookings: [], admin_list_blocked_phones: []
  };
  const calls = [];
  await page.route('**/site-config.json', route => route.fulfill({json:config}));
  await page.route('https://maps.google.com/**', route => route.fulfill({body:''}));
  await page.routeWebSocket('wss://mock.supabase.co/**', socket => socket.close());
  await page.route('https://mock.supabase.co/rest/v1/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({status:204, headers:cors});
    const table = new URL(request.url()).pathname.split('/').pop();
    calls.push(table);
    const result = handlers[table] ? await handlers[table](request.postDataJSON()) : {json:tables[table]};
    return route.fulfill({headers:cors, ...result});
  });
  return {calls, tables};
}

async function openAdmin(page) {
  await page.addInitScript(() => sessionStorage.setItem('dkn_admin_token', 'test'));
  await page.goto('/admin.html');
  await expect(page.locator('#admin-status')).toContainText('Đã tải');
  await expect(page.locator('#refresh-admin')).toBeEnabled();
}

test('tải lại cấu hình, cập nhật ngày nghỉ và chỉ tải bản đồ khi tới gần', async ({page}) => {
  await page.setViewportSize({width:320,height:640});
  const {calls,tables} = await mockShop(page);
  await page.route('**/site-config.json', route => route.abort(), {times:1});
  await page.goto('/');
  await expect(page.locator('#reload-slots')).toBeVisible();
  await expect(page.locator('.map-wrap iframe')).not.toHaveAttribute('src', /maps/);
  await page.locator('#reload-slots').click();
  await expect(page.locator('#slots .slot').first()).toBeVisible();
  await expect(page.locator('#announcement')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#days button').nth(1).click();
  await page.locator('#slots .slot').first().click();
  await expect(page.locator('#submit-booking')).toBeEnabled();
  tables.closed_days.push({local_date:nextDays()[1], notice:'Nghỉ đột xuất'});
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.locator('#slots')).toContainText('Nghỉ đột xuất');
  await expect(page.locator('#submit-booking')).toBeDisabled();
  await expect(page.locator('#selected-summary')).toHaveText('Chưa chọn khung giờ');
  expect(calls.filter(name => name === 'weekly_hours')).toHaveLength(1);
  expect(calls.filter(name => name === 'shop_settings')).toHaveLength(1);
  expect(calls).not.toContain('services');
  await page.locator('#lien-he').scrollIntoViewIfNeeded();
  await expect(page.locator('.map-wrap iframe')).toHaveAttribute('src', /maps.google.com/);
});

test('không xác nhận nhầm nhóm nhỏ hơn khi tiệm giảm số chỗ', async ({page}) => {
  const {tables} = await mockShop(page);
  await page.goto('/');
  await page.locator('#days button').nth(1).click();
  await page.locator('.people-option').nth(1).click();
  await page.locator('#slots .slot').first().click();
  await expect(page.locator('#submit-booking')).toBeEnabled();
  tables.availability = tables.availability.map(row => ({...row, capacity:1, remaining:1}));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.locator('#booking-error')).toContainText('kiểm tra số người');
  await expect(page.locator('#submit-booking')).toBeDisabled();
});

test('chỉ lưu ngày có thay đổi và giữ đúng số chỗ của tiệm', async ({page}) => {
  const writes = [];
  await mockShop(page, {admin_configure: body => {
    writes.push(body);
    return {json:{}};
  }});
  await openAdmin(page);
  const open = page.getByLabel('Thứ 2 mở cửa');
  await open.fill('08:30');
  await page.locator('#hours-form button').click();
  await expect(page.locator('#admin-toast')).toContainText('Đã lưu');
  await page.locator('#hours-form button').click();
  await expect(page.locator('#hours-form button')).toBeEnabled();
  expect(writes).toEqual([{p_kind:'hours', p_remove:false,
    p_data:{weekday:1, opens:'08:30:00', closes:'20:00:00', capacity:4}}]);
});

test('mất mạng khi tải cấu hình không làm mất phiên hoặc xóa giờ đã lưu', async ({page}) => {
  let fail = true;
  await mockShop(page, {weekly_hours: () => fail ? {status:503,json:{}} : {json:demoData().hours}});
  await openAdmin(page);
  await expect(page.locator('#admin-error')).toContainText('Tải lại');
  await expect(page.locator('#hours-form button')).toBeDisabled();
  fail = false;
  await page.locator('#refresh-admin').click();
  await expect(page.locator('#hours-form button')).toBeEnabled();
  await expect(page.locator('.hours-row')).toHaveCount(7);
  await expect(page.locator('#admin-error')).toBeHidden();
});

test('kết quả lọc lịch cũ không ghi đè lần lọc mới', async ({page}) => {
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  await mockShop(page, {admin_list_bookings: async ({p_phone}) => {
    if (p_phone === '0901234567') {
      started.resolve();
      await gate.promise;
    }
    return {json:p_phone ? [{phone:p_phone,customer_name:'Khách thử',people:1,
      starts_at:nextDays()[1]+'T09:00:00+07:00',status:'confirmed'}] : []};
  }});
  await openAdmin(page);
  const filter = page.locator('#filter-phone');
  await filter.fill('0901234567');
  await page.locator('#load-bookings').click();
  await started.promise;
  await filter.fill('0901234568');
  await page.locator('#load-bookings').click();
  await expect(page.locator('.booking-phone')).toHaveText('0901234568');
  gate.resolve();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.booking-phone')).toHaveText('0901234568');
});

test('đổi ngày nhanh không hiện nhầm giờ của ngày cũ', async ({page}) => {
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  const days = nextDays();
  await mockShop(page, {admin_day_slots: async ({p_date}) => {
    if (p_date === days[1]) {
      started.resolve();
      await gate.promise;
    }
    const time = p_date === days[1] ? '09:00:00' : '11:00:00';
    return {json:{closed:false, slots:[{time, capacity:4, reserved:0, blocked:0, remaining:4}]}};
  }});
  await openAdmin(page);
  await page.locator('#day-slots-date').fill(days[1]);
  await started.promise;
  await page.locator('#day-slots-date').fill(days[2]);
  await expect(page.locator('.day-slot-card h3')).toHaveText('11:00');
  gate.resolve();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.day-slot-card h3')).toHaveText('11:00');
});
