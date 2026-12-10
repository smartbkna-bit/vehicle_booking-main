'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'car_booking',
  waitForConnections: true,
  connectionLimit: Number(process.env.DB_CONNECTION_LIMIT || 10),
  charset: 'utf8mb4',
  dateStrings: true
});

const genId = prefix => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const json = (value, fallback = []) => {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch (_) {
    return fallback;
  }
};

const sqlDate = value => value ? new Date(value) : null;

function datePart(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  return new Date(value).toISOString().slice(0, 10);
}

function timePart(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.length >= 8 ? value.slice(0, 8) : `${value}:00`;
  return new Date(value).toTimeString().slice(0, 8);
}

function combineDateTime(date, time) {
  if (!date || !time) return null;
  return `${datePart(date)} ${timePart(time)}`;
}

function mapUser(row) {
  return row ? {
    ...row,
    name: row.full_name,
    department: row.department_name || '',
    driverId: row.driver_id || null
  } : null;
}

function mapDriver(row) {
  return row ? {
    ...row,
    name: row.full_name || row.name || '',
    licenseNo: row.license_no || '',
    vehicleId: row.vehicle_id || null,
    userId: row.user_id || null,
    username: row.username || null,
    hasLogin: !!row.user_id
  } : null;
}

function mapVehicle(row) {
  return row ? {
    ...row,
    plate: row.plate_number,
    type: row.vehicle_type_id,
    driverId: row.driver_id || null,
    fuelCardNo: row.fuel_card_no || '',
    fuelLimit: Number(row.fuel_limit) || 0,
    fuelUsed: Number(row.fuel_used) || 0,
    tollCardNo: row.toll_card_no || '',
    tollLimit: Number(row.toll_limit) || 0,
    tollUsed: Number(row.toll_used) || 0,
    mileage: Number(row.mileage) || 0,
    driverName: row.driver_name || null,
    driverPhone: row.driver_phone || null
  } : null;
}

function mapTrip(row) {
  if (!row || !row.trip_report_id) {
    return {
      odometerStart: null,
      odometerEnd: null,
      distanceKm: null,
      fuelCost: null,
      tollCount: null,
      tollCost: null,
      notes: null,
      receipts: [],
      reportedBy: null,
      completedAt: null,
      reportedAt: null
    };
  }

  const start = row.start_mileage == null ? null : Number(row.start_mileage);
  const end = row.end_mileage == null ? null : Number(row.end_mileage);

  return {
    odometerStart: start,
    odometerEnd: end,
    distanceKm: start != null && end != null ? Math.max(0, end - start) : null,
    fuelCost: null,
    tollCount: null,
    tollCost: null,
    notes: row.trip_notes || null,
    receipts: [],
    reportedBy: null,
    completedAt: row.trip_end_time || null,
    reportedAt: row.trip_created_at || null
  };
}

function mapBooking(row, poolWith = []) {
  const start = row.start_datetime || null;
  const end = row.end_datetime || null;

  return {
    id: row.booking_id,
    userId: row.requester_id,
    departmentId: row.department_id || null,
    date: datePart(start),
    startTime: timePart(start),
    endTime: timePart(end),
    startDatetime: start,
    endDatetime: end,
    origin: row.origin || '',
    destination: row.destination || '',
    reason: row.purpose || '',
    purpose: row.purpose || '',
    jobDetail: row.purpose || '',
    passengers: Number(row.passenger_count) || 1,
    status: row.status,
    vehicleId: row.vehicle_id || null,
    driverId: row.driver_id || null,
    requestedVehicleType: row.vehicle_type_id || null,
    poolWith,
    createdAt: row.created_at,
    approvedBy: row.approver_id || null,
    approvedAt: null,
    rejectReason: null,
    trip: mapTrip(row),
    userName: row.user_name || 'ไม่ทราบผู้ใช้',
    department: row.department_name || '',
    vehiclePlate: row.vehicle_plate || null,
    vehicleType: row.vehicle_type_label || row.vehicle_type_id || null,
    driverName: row.driver_name || null
  };
}

const bookingSelect = `
  SELECT
    b.*,
    u.full_name AS user_name,
    dpt.department_name AS department_name,
    v.plate_number AS vehicle_plate,
    v.vehicle_type_id AS vehicle_type_id,
    vt.type_name AS vehicle_type_label,
    v.driver_id AS driver_id,
    du.full_name AS driver_name,
    tr.trip_report_id AS trip_report_id,
    tr.start_mileage AS start_mileage,
    tr.end_mileage AS end_mileage,
    tr.notes AS trip_notes,
    tr.end_time AS trip_end_time,
    tr.created_at AS trip_created_at
  FROM bookings b
  LEFT JOIN users u ON u.id = b.requester_id
  LEFT JOIN departments dpt ON dpt.id = b.department_id
  LEFT JOIN vehicles v ON v.id = b.vehicle_id
  LEFT JOIN vehicle_types vt ON vt.id = v.vehicle_type_id
  LEFT JOIN drivers dr ON dr.id = v.driver_id
  LEFT JOIN users du ON du.id = dr.user_id
  LEFT JOIN trip_reports tr ON tr.booking_id = b.booking_id`;

async function poolWith(id) {
  const [rows] = await pool.execute(
    'SELECT joined_booking_id FROM booking_pool WHERE booking_id = ?',
    [id]
  );
  return rows.map(row => row.joined_booking_id);
}

async function mapBookings(rows) {
  const output = [];
  for (const row of rows) {
    output.push(mapBooking(row, await poolWith(row.booking_id)));
  }
  return output;
}

async function bookingById(id) {
  const [rows] = await pool.execute(
    `${bookingSelect} WHERE b.booking_id = ?`,
    [id]
  );
  return rows.length ? (await mapBookings(rows))[0] : null;
}

function findUserByUsername(username) {
  return pool.execute(
    `SELECT u.*, d.department_name
     FROM users u
     LEFT JOIN departments d ON d.id = u.department_id
     WHERE u.username = ?
     LIMIT 1`,
    [username]
  ).then(([rows]) => mapUser(rows[0]));
}

async function findUserById(id) {
  const [rows] = await pool.execute(
    `SELECT u.*, d.department_name, dr.id AS driver_id
     FROM users u
     LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN drivers dr ON dr.user_id = u.id
     WHERE u.id = ?
     LIMIT 1`,
    [id]
  );
  return mapUser(rows[0]);
}

async function listUsers() {
  const [rows] = await pool.query(
    `SELECT u.*, d.department_name, dr.id AS driver_id
     FROM users u
     LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN drivers dr ON dr.user_id = u.id
     ORDER BY u.full_name`
  );
  return rows.map(mapUser);
}
async function listDepartments() {
  const [rows] = await pool.query(
    'SELECT id, department_name AS name FROM departments ORDER BY department_name'
  );
  return rows;
}

async function listVehicleTypes() {
  const [rows] = await pool.query(
    'SELECT id, type_name AS label, color FROM vehicle_types ORDER BY type_name'
  );
  return rows;
}

async function listVehicles() {
  const [rows] = await pool.query(`
    SELECT
      v.*,
      d.phone AS driver_phone,
      d.license_no,
      u.full_name AS driver_name
    FROM vehicles v
    LEFT JOIN drivers d ON d.id = v.driver_id
    LEFT JOIN users u ON u.id = d.user_id
    ORDER BY v.plate_number
  `);
  return rows.map(mapVehicle);
}

async function findVehicleById(id) {
  const [rows] = await pool.execute(`
    SELECT
      v.*,
      d.phone AS driver_phone,
      d.license_no,
      u.full_name AS driver_name
    FROM vehicles v
    LEFT JOIN drivers d ON d.id = v.driver_id
    LEFT JOIN users u ON u.id = d.user_id
    WHERE v.id = ?
  `, [id]);

  return mapVehicle(rows[0]);
}

async function createVehicle(data) {
  const id = genId('v');

  await pool.execute(`
    INSERT INTO vehicles (
      id, plate_number, vehicle_type_id, status, driver_id,
      fuel_card_no, fuel_limit, fuel_used,
      toll_card_no, toll_limit, toll_used, mileage
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    id,
    data.plate,
    data.type,
    data.status || 'available',
    data.driverId || null,
    data.fuelCardNo || '',
    Number(data.fuelLimit) || 0,
    Number(data.fuelUsed) || 0,
    data.tollCardNo || '',
    Number(data.tollLimit) || 0,
    Number(data.tollUsed) || 0,
    Number(data.mileage) || 0
  ]);

  return findVehicleById(id);
}

async function updateVehicle(id, patch) {
  const fields = {
    plate: 'plate_number',
    type: 'vehicle_type_id',
    status: 'status',
    driverId: 'driver_id',
    fuelCardNo: 'fuel_card_no',
    fuelLimit: 'fuel_limit',
    fuelUsed: 'fuel_used',
    tollCardNo: 'toll_card_no',
    tollLimit: 'toll_limit',
    tollUsed: 'toll_used',
    mileage: 'mileage'
  };

  const set = [];
  const values = [];

  for (const [key, column] of Object.entries(fields)) {
    if (patch[key] !== undefined) {
      set.push(`${column} = ?`);
      values.push(patch[key] === '' ? null : patch[key]);
    }
  }

  if (set.length) {
    values.push(id);
    await pool.execute(
      `UPDATE vehicles SET ${set.join(', ')} WHERE id = ?`,
      values
    );
  }

  return findVehicleById(id);
}

async function deleteVehicle(id) {
  const [result] = await pool.execute(
    'DELETE FROM vehicles WHERE id = ?',
    [id]
  );
  return result.affectedRows > 0;
}

async function driverRows(where = '', params = []) {
  const [rows] = await pool.execute(`
    SELECT
      d.*,
      u.username,
      u.full_name,
      v.id AS vehicle_id
    FROM drivers d
    LEFT JOIN users u ON u.id = d.user_id
    LEFT JOIN vehicles v ON v.driver_id = d.id
    ${where}
    ORDER BY u.full_name
  `, params);

  return rows;
}

async function listDrivers() {
  return (await driverRows()).map(mapDriver);
}

async function findDriverById(id) {
  const rows = await driverRows('WHERE d.id = ?', [id]);
  return mapDriver(rows[0]);
}

async function findDriverByUserId(id) {
  const rows = await driverRows('WHERE d.user_id = ?', [id]);
  return mapDriver(rows[0]);
}

async function createDriver(data) {
  const id = genId('d');
  let userId = data.userId || null;

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    if (data.username) {
      const [exists] = await connection.execute(
        'SELECT id FROM users WHERE username = ?',
        [data.username]
      );

      if (exists.length) {
        throw new Error('ชื่อผู้ใช้งานนี้ถูกใช้แล้ว กรุณาเลือกชื่ออื่น');
      }

      userId = genId('u');

      await connection.execute(`
        INSERT INTO users
          (id, username, password, full_name, role, department_id, created_at)
        VALUES (?, ?, ?, ?, 'driver', ?, NOW())
      `, [
        userId,
        data.username,
        data.password || null,
        data.name,
        data.departmentId || null
      ]);
    }

    if (!userId) {
      throw new Error('กรุณาระบุ User ID ของพนักงานขับรถ');
    }

    await connection.execute(`
      INSERT INTO drivers (id, user_id, phone, license_no)
      VALUES (?, ?, ?, ?)
    `, [
      id,
      userId,
      data.phone || '',
      data.licenseNo || ''
    ]);

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  return findDriverById(id);
}

async function updateDriver(id, patch) {
  const current = await findDriverById(id);
  if (!current) return null;

  const fields = {
    phone: 'phone',
    licenseNo: 'license_no'
  };

  const set = [];
  const values = [];

  for (const [key, column] of Object.entries(fields)) {
    if (patch[key] !== undefined) {
      set.push(`${column} = ?`);
      values.push(patch[key]);
    }
  }

  if (set.length) {
    values.push(id);
    await pool.execute(
      `UPDATE drivers SET ${set.join(', ')} WHERE id = ?`,
      values
    );
  }

  if (current.userId) {
    const userFields = {
      name: 'full_name',
      username: 'username',
      password: 'password'
    };

    const userSet = [];
    const userValues = [];

    for (const [key, column] of Object.entries(userFields)) {
      if (patch[key] !== undefined) {
        userSet.push(`${column} = ?`);
        userValues.push(patch[key]);
      }
    }

    if (userSet.length) {
      userValues.push(current.userId);
      await pool.execute(
        `UPDATE users SET ${userSet.join(', ')} WHERE id = ?`,
        userValues
      );
    }
  }

  return findDriverById(id);
}

async function deleteDriver(id) {
  const [result] = await pool.execute(
    'DELETE FROM drivers WHERE id = ?',
    [id]
  );
  return result.affectedRows > 0;
}
async function listBookings() {
  const [rows] = await pool.query(
    `${bookingSelect} ORDER BY b.start_datetime DESC`
  );
  return mapBookings(rows);
}

async function listApprovedBookings() {
  const [rows] = await pool.query(`
    ${bookingSelect}
    WHERE b.status IN ('approved', 'completed')
    ORDER BY b.start_datetime DESC
  `);
  return mapBookings(rows);
}

async function listBookingsByUser(id) {
  const [rows] = await pool.execute(`
    ${bookingSelect}
    WHERE b.requester_id = ?
    ORDER BY b.start_datetime DESC
  `, [id]);

  return mapBookings(rows);
}

async function listBookingsByDepartment(name) {
  const [rows] = await pool.execute(`
    ${bookingSelect}
    WHERE dpt.department_name = ?
    ORDER BY b.start_datetime DESC
  `, [name]);

  return mapBookings(rows);
}

async function listBookingsForEmployee(department) {
  const [rows] = await pool.execute(`
    ${bookingSelect}
    WHERE (
      dpt.department_name = ?
      OR b.status IN ('approved', 'completed')
    )
    ORDER BY b.start_datetime DESC
  `, [department]);

  return mapBookings(rows);
}

async function listBookingsByDriver(id) {
  const [rows] = await pool.execute(`
    ${bookingSelect}
    WHERE v.driver_id = ?
      AND b.status IN ('approved', 'completed')
    ORDER BY b.start_datetime DESC
  `, [id]);

  return mapBookings(rows);
}

async function findBookingById(id) {
  return bookingById(id);
}

async function createBooking(data) {
  const id = genId('b');

  const start = data.startDatetime ||
    combineDateTime(data.date, data.startTime);

  const end = data.endDatetime ||
    combineDateTime(data.date, data.endTime);

  if (!data.userId) {
    throw new Error('ไม่พบรหัสผู้จอง');
  }

  if (!start || !end || new Date(end) <= new Date(start)) {
    throw new Error('กรุณาตรวจสอบวันและเวลาที่จอง');
  }

  const [users] = await pool.execute(
    'SELECT department_id FROM users WHERE id = ?',
    [data.userId]
  );

  if (!users.length) {
    throw new Error('ไม่พบข้อมูลผู้จองในระบบ');
  }

  await pool.execute(`
    INSERT INTO bookings (
      booking_id,
      requester_id,
      department_id,
      vehicle_id,
      start_datetime,
      end_datetime,
      origin,
      destination,
      purpose,
      passenger_count,
      status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    id,
    data.userId,
    data.departmentId || users[0].department_id || null,
    data.vehicleId || null,
    start,
    end,
    data.origin || null,
    data.destination || null,
    data.purpose || data.reason || data.jobDetail || null,
    Number(data.passengers) || 1,
    data.status || 'pending'
  ]);

  return bookingById(id);
}

async function updateBooking(id, patch) {
  const fields = {
    userId: 'requester_id',
    departmentId: 'department_id',
    vehicleId: 'vehicle_id',
    origin: 'origin',
    destination: 'destination',
    purpose: 'purpose',
    passengers: 'passenger_count',
    status: 'status',
    approvedBy: 'approver_id'
  };

  const set = [];
  const values = [];

  for (const [key, column] of Object.entries(fields)) {
    if (patch[key] !== undefined) {
      set.push(`${column} = ?`);
      values.push(patch[key] === '' ? null : patch[key]);
    }
  }

  const [currentRows] = await pool.execute(
    'SELECT * FROM bookings WHERE booking_id = ?',
    [id]
  );

  if (!currentRows.length) return null;

  const current = currentRows[0];

  const newStart = patch.startDatetime ||
    (patch.date || patch.startTime
      ? combineDateTime(
          patch.date || datePart(current.start_datetime),
          patch.startTime || timePart(current.start_datetime)
        )
      : null);

  const newEnd = patch.endDatetime ||
    (patch.date || patch.endTime
      ? combineDateTime(
          patch.date || datePart(current.end_datetime),
          patch.endTime || timePart(current.end_datetime)
        )
      : null);

  if (newStart) {
    set.push('start_datetime = ?');
    values.push(newStart);
  }

  if (newEnd) {
    set.push('end_datetime = ?');
    values.push(newEnd);
  }

  if (newStart || newEnd) {
    const start = newStart || current.start_datetime;
    const end = newEnd || current.end_datetime;

    if (new Date(end) <= new Date(start)) {
      throw new Error('เวลาเดินทางสิ้นสุดต้องอยู่หลังเวลาเริ่มต้น');
    }
  }

  if (set.length) {
    values.push(id);
    await pool.execute(
      `UPDATE bookings SET ${set.join(', ')} WHERE booking_id = ?`,
      values
    );
  }

  if (patch.poolWith !== undefined) {
    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();

      await connection.execute(
        'DELETE FROM booking_pool WHERE booking_id = ? OR joined_booking_id = ?',
        [id, id]
      );

      for (const otherId of patch.poolWith) {
        if (otherId === id) continue;

        await connection.execute(`
          INSERT IGNORE INTO booking_pool
            (booking_id, joined_booking_id)
          VALUES (?, ?)
        `, [id, otherId]);

        await connection.execute(`
          INSERT IGNORE INTO booking_pool
            (booking_id, joined_booking_id)
          VALUES (?, ?)
        `, [otherId, id]);
      }

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  return bookingById(id);
}

async function deleteBooking(id) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    await connection.execute(`
      DELETE FROM booking_pool
      WHERE booking_id = ? OR joined_booking_id = ?
    `, [id, id]);

    await connection.execute(
      'DELETE FROM notifications WHERE booking_id = ?',
      [id]
    );

    await connection.execute(
      'DELETE FROM trip_reports WHERE booking_id = ?',
      [id]
    );

    await connection.execute(
      'UPDATE expenses SET booking_id = NULL WHERE booking_id = ?',
      [id]
    );

    const [result] = await connection.execute(
      'DELETE FROM bookings WHERE booking_id = ?',
      [id]
    );

    await connection.commit();
    return result.affectedRows > 0;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function findPossibleDuplicates(booking) {
  const start = combineDateTime(booking.date, booking.startTime);
  const end = combineDateTime(booking.date, booking.endTime);

  const [rows] = await pool.execute(`
    ${bookingSelect}
    WHERE b.booking_id <> ?
      AND b.status = 'pending'
      AND b.start_datetime < ?
      AND b.end_datetime > ?
      AND LOWER(REPLACE(COALESCE(b.destination, ''), ' ', ''))
          LIKE CONCAT('%', LEFT(
            LOWER(REPLACE(?, ' ', '')), 6
          ), '%')
  `, [
    booking.id || '',
    end,
    start,
    booking.destination || ''
  ]);

  return mapBookings(rows);
}

async function findVehicleConflict(
  vehicleId,
  date,
  start,
  end,
  exclude = []
) {
  const startDatetime = combineDateTime(date, start);
  const endDatetime = combineDateTime(date, end);

  const placeholders = exclude.map(() => '?').join(',');

  const exclusion = exclude.length
    ? `AND b.booking_id NOT IN (${placeholders})`
    : '';

  const [rows] = await pool.execute(`
    ${bookingSelect}
    WHERE b.status IN ('pending', 'approved', 'completed')
      AND b.vehicle_id = ?
      AND b.start_datetime < ?
      AND b.end_datetime > ?
      ${exclusion}
    LIMIT 1
  `, [
    vehicleId,
    endDatetime,
    startDatetime,
    ...exclude
  ]);

  return rows.length ? (await mapBookings(rows))[0] : null;
}

async function getBookingAvailability(
  date,
  start,
  end,
  vehicleType,
  excludeId = null
) {
  const startDatetime = combineDateTime(date, start);
  const endDatetime = combineDateTime(date, end);

  const [rows] = await pool.execute(`
    SELECT COUNT(*) AS availableCount
    FROM vehicles v
    WHERE v.vehicle_type_id = ?
      AND v.status = 'available'
      AND NOT EXISTS (
        SELECT 1
        FROM bookings b
        WHERE b.vehicle_id = v.id
          AND b.status IN ('pending', 'approved', 'completed')
          AND b.start_datetime < ?
          AND b.end_datetime > ?
          ${excludeId ? 'AND b.booking_id <> ?' : ''}
      )
  `, [
    vehicleType,
    endDatetime,
    startDatetime,
    ...(excludeId ? [excludeId] : [])
  ]);

  return Number(rows[0].availableCount) || 0;
}

async function getDayOverview(date, start, end, excludeId) {
  const startDatetime = combineDateTime(date, start);
  const endDatetime = combineDateTime(date, end);

  const exclusion = excludeId
    ? 'AND booking_id <> ?'
    : '';

  const params = [date];

  if (excludeId) params.push(excludeId);

  const [[count]] = await pool.execute(`
    SELECT
      SUM(status = 'approved') AS approvedCount,
      SUM(status = 'pending') AS pendingCount
    FROM bookings
    WHERE DATE(start_datetime) = ?
    ${exclusion}
  `, params);

  const vehicleParams = [startDatetime, endDatetime];

  if (excludeId) vehicleParams.push(excludeId);

  const [rows] = await pool.execute(`
    SELECT
      v.id,
      v.plate_number AS plate,
      v.vehicle_type_id AS type,
      v.status,
      b.booking_id AS conflict_id,
      b.start_datetime AS conflict_start,
      b.end_datetime AS conflict_end,
      b.destination,
      u.full_name AS conflict_user
    FROM vehicles v
    LEFT JOIN bookings b
      ON b.vehicle_id = v.id
      AND b.status IN ('approved', 'completed', 'pending')
      AND b.start_datetime < ?
      AND b.end_datetime > ?
      ${excludeId ? 'AND b.booking_id <> ?' : ''}
    LEFT JOIN users u ON u.id = b.requester_id
    ORDER BY v.plate_number
  `, vehicleParams);

  const vehicles = rows.map(v => ({
    id: v.id,
    plate: v.plate,
    type: v.type,
    maintenance: v.status !== 'available',
    busy: !!v.conflict_id,
    conflict: v.conflict_id ? {
      bookingId: v.conflict_id,
      userName: v.conflict_user || '-',
      startTime: v.conflict_start,
      endTime: v.conflict_end,
      destination: v.destination
    } : null
  }));

  const available = vehicles.filter(
    v => !v.maintenance && !v.busy
  ).length;

  return {
    date,
    requestedStart: start,
    requestedEnd: end,
    approvedCount: Number(count.approvedCount) || 0,
    pendingCount: Number(count.pendingCount) || 0,
    totalVehicles: vehicles.length,
    availableCount: available,
    vehicles,
    quotaFull: available === 0
  };
}
async function listNotificationsByUser(id) {
  const [rows] = await pool.execute(`
    SELECT
      notification_id AS id,
      user_id AS userId,
      title,
      notification_type AS type,
      message,
      booking_id AS relatedBookingId,
      is_read AS \`read\`,
      created_at AS createdAt
    FROM notifications
    WHERE user_id = ?
    ORDER BY created_at DESC
  `, [id]);

  return rows;
}

async function createNotification(data) {
  const now = new Date();

  const [result] = await pool.execute(`
    INSERT INTO notifications (
      user_id,
      booking_id,
      title,
      message,
      notification_type,
      is_read,
      created_at
    ) VALUES (?, ?, ?, ?, ?, 0, ?)
  `, [
    data.userId,
    data.relatedBookingId || null,
    data.title || 'แจ้งเตือน',
    data.message,
    data.type || null,
    now
  ]);

  return {
    id: result.insertId,
    userId: data.userId,
    title: data.title || 'แจ้งเตือน',
    type: data.type || null,
    message: data.message,
    relatedBookingId: data.relatedBookingId || null,
    read: false,
    createdAt: now
  };
}

async function markNotificationRead(id, userId) {
  const [result] = await pool.execute(`
    UPDATE notifications
    SET is_read = 1
    WHERE notification_id = ? AND user_id = ?
  `, [id, userId]);

  if (!result.affectedRows) return null;

  const [rows] = await pool.execute(`
    SELECT
      notification_id AS id,
      user_id AS userId,
      title,
      notification_type AS type,
      message,
      booking_id AS relatedBookingId,
      is_read AS \`read\`,
      created_at AS createdAt
    FROM notifications
    WHERE notification_id = ?
  `, [id]);

  return rows[0] || null;
}

async function markAllNotificationsRead(id) {
  await pool.execute(
    'UPDATE notifications SET is_read = 1 WHERE user_id = ?',
    [id]
  );
}

async function listAdminUserIds() {
  const [rows] = await pool.query(
    "SELECT id FROM users WHERE role = 'admin'"
  );

  return rows.map(row => row.id);
}

// ==========================================
// EXPENSES
// ==========================================

async function listExpenses() {
  const [rows] = await pool.query(`
    SELECT
      expense_id AS id,
      booking_id AS bookingId,
      recorded_by AS recordedBy,
      NULL AS vehicleId,
      expense_type AS type,
      expense_date AS date,
      amount,
      description AS detail,
      receipt_url AS receiptUrl
    FROM expenses
    ORDER BY expense_date DESC
  `);

  return rows;
}

async function createExpense(data) {
  const [result] = await pool.execute(`
    INSERT INTO expenses (
      booking_id,
      expense_type,
      description,
      amount,
      expense_date,
      receipt_url,
      recorded_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `, [
    data.bookingId || null,
    data.type,
    data.detail || data.description || '',
    Number(data.amount) || 0,
    data.date,
    data.receiptUrl || null,
    data.recordedBy || null
  ]);

  const [rows] = await pool.execute(`
    SELECT
      expense_id AS id,
      booking_id AS bookingId,
      recorded_by AS recordedBy,
      expense_type AS type,
      expense_date AS date,
      amount,
      description AS detail,
      receipt_url AS receiptUrl
    FROM expenses
    WHERE expense_id = ?
  `, [result.insertId]);

  return rows[0] || null;
}

async function removeExpensesByBooking(bookingId) {
  const [result] = await pool.execute(
    'DELETE FROM expenses WHERE booking_id = ?',
    [bookingId]
  );

  return result.affectedRows;
}

// ==========================================
// TRIP REPORTS
// ==========================================

async function saveTrip(connection, bookingId, trip) {
  const [existing] = await connection.execute(
    'SELECT trip_report_id FROM trip_reports WHERE booking_id = ? LIMIT 1',
    [bookingId]
  );

  const startMileage = trip.odometerStart ?? null;
  const endMileage = trip.odometerEnd ?? null;

  const values = [
    trip.driverId || null,
    trip.vehicleId || null,
    sqlDate(trip.startTime),
    sqlDate(trip.endTime || trip.completedAt),
    trip.startLocation || null,
    trip.endLocation || null,
    startMileage,
    endMileage,
    trip.notes || null
  ];

  if (existing.length) {
    await connection.execute(`
      UPDATE trip_reports SET
        driver_id = ?,
        vehicle_id = ?,
        start_time = ?,
        end_time = ?,
        start_location = ?,
        end_location = ?,
        start_mileage = ?,
        end_mileage = ?,
        notes = ?
      WHERE trip_report_id = ?
    `, [...values, existing[0].trip_report_id]);
  } else {
    await connection.execute(`
      INSERT INTO trip_reports (
        booking_id,
        driver_id,
        vehicle_id,
        start_time,
        end_time,
        start_location,
        end_location,
        start_mileage,
        end_mileage,
        notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [bookingId, ...values]);
  }
}

async function reportSummaryByVehicle() {
  const [rows] = await pool.query(`
    SELECT
      v.id AS vehicleId,
      v.plate_number AS plate,
      v.vehicle_type_id AS type,
      v.fuel_limit AS fuelLimit,
      v.fuel_used AS fuelUsed,
      v.toll_limit AS tollLimit,
      v.toll_used AS tollUsed,

      COALESCE(SUM(
        CASE WHEN e.expense_type = 'fuel'
        THEN e.amount ELSE 0 END
      ), 0) AS fuelExpense,

      COALESCE(SUM(
        CASE WHEN e.expense_type = 'toll'
        THEN e.amount ELSE 0 END
      ), 0) AS tollExpense,

      COALESCE(SUM(
        CASE WHEN e.expense_type = 'repair'
        THEN e.amount ELSE 0 END
      ), 0) AS repairExpense,

      COUNT(DISTINCT CASE
        WHEN b.status IN ('approved', 'completed')
        THEN b.booking_id
      END) AS tripCount,

      COALESCE(SUM(DISTINCT
        CASE
          WHEN tr.start_mileage IS NOT NULL
           AND tr.end_mileage IS NOT NULL
          THEN GREATEST(tr.end_mileage - tr.start_mileage, 0)
          ELSE 0
        END
      ), 0) AS totalKm

    FROM vehicles v

    LEFT JOIN bookings b
      ON b.vehicle_id = v.id

    LEFT JOIN trip_reports tr
      ON tr.booking_id = b.booking_id

    LEFT JOIN expenses e
      ON e.booking_id = b.booking_id

    GROUP BY v.id
    ORDER BY v.plate_number
  `);

  return rows.map(row => ({
    ...row,
    fuelLimit: Number(row.fuelLimit) || 0,
    fuelUsed: Number(row.fuelUsed) || 0,
    tollLimit: Number(row.tollLimit) || 0,
    tollUsed: Number(row.tollUsed) || 0,
    fuelExpense: Number(row.fuelExpense) || 0,
    tollExpense: Number(row.tollExpense) || 0,
    repairExpense: Number(row.repairExpense) || 0,
    totalExpense:
      Number(row.fuelExpense) +
      Number(row.tollExpense) +
      Number(row.repairExpense),
    tripCount: Number(row.tripCount) || 0,
    totalKm: Number(row.totalKm) || 0
  }));
}

async function reportTripLog() {
  const [rows] = await pool.query(`
    ${bookingSelect}
    WHERE b.status IN ('approved', 'completed')
    ORDER BY b.start_datetime DESC
  `);

  return mapBookings(rows);
}

// ==========================================
// EXPORT FUNCTIONS
// ==========================================

module.exports = {
  findUserByUsername,
  findUserById,
  listUsers,

  listDepartments,
  listVehicleTypes,

  listVehicles,
  findVehicleById,
  createVehicle,
  updateVehicle,
  deleteVehicle,

  listDrivers,
  findDriverById,
  findDriverByUserId,
  createDriver,
  updateDriver,
  deleteDriver,

  listBookings,
  listApprovedBookings,
  listBookingsByUser,
  listBookingsByDepartment,
  listBookingsForEmployee,
  listBookingsByDriver,
  findBookingById,
  createBooking,
  updateBooking,
  deleteBooking,

  findPossibleDuplicates,
  findVehicleConflict,
  getBookingAvailability,
  getDayOverview,

  listNotificationsByUser,
  createNotification,
  markNotificationRead,
  markAllNotificationsRead,
  listAdminUserIds,

  listExpenses,
  createExpense,
  removeExpensesByBooking,

  saveTrip,
  reportSummaryByVehicle,
  reportTripLog
};