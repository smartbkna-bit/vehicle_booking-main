const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'car_booking', waitForConnections: true,
  connectionLimit: Number(process.env.DB_CONNECTION_LIMIT || 10), charset: 'utf8mb4', dateStrings: true
});

const genId = prefix => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const json = (value, fallback = []) => { if (value == null) return fallback; if (typeof value !== 'string') return value; try { return JSON.parse(value); } catch (_) { return fallback; } };
const sqlDate = value => value ? new Date(value) : null;
function mapUser(row) { return row ? { ...row, name: row.full_name, department: row.department_name || '', driverId: row.driver_id || null } : null; }
function mapDriver(row) { return row ? { ...row, name: row.full_name || row.name || '', licenseNo: row.license_no || '', vehicleId: row.vehicle_id || null, userId: row.user_id || null, username: row.username || null, hasLogin: !!row.user_id } : null; }
function mapVehicle(row) { return row ? { ...row, plate: row.plate_number, type: row.vehicle_type_id, driverId: row.driver_id || null, fuelCardNo: row.fuel_card_no || '', fuelLimit: Number(row.fuel_limit) || 0, fuelUsed: Number(row.fuel_used) || 0, tollCardNo: row.toll_card_no || '', tollLimit: Number(row.toll_limit) || 0, tollUsed: Number(row.toll_used) || 0, mileage: Number(row.mileage) || 0, driverName: row.driver_name || null, driverPhone: row.driver_phone || null } : null; }
function mapTrip(row) { return { odometerStart: row && row.odometer_start, odometerEnd: row && row.odometer_end, distanceKm: row && row.distance_km, fuelCost: row && row.fuel_cost, tollCount: row && row.toll_count, tollCost: row && row.toll_cost, notes: row && row.notes || null, receipts: json(row && row.receipts), reportedBy: row && row.reported_by || null, completedAt: row && row.completed_at, reportedAt: row && row.reported_at || null }; }
function mapBooking(row, poolWith = []) { return { id: row.id, userId: row.user_id, date: row.booking_date, startTime: row.start_time, endTime: row.end_time, destination: row.destination, reason: row.reason, jobDetail: row.job_detail || '', passengers: row.passengers, status: row.status, vehicleId: row.vehicle_id || null, driverId: row.driver_id || null, requestedVehicleType: row.requested_vehicle_type || null, poolWith, createdAt: row.created_at, approvedBy: row.approved_by || null, approvedAt: row.approved_at || null, rejectReason: row.reject_reason || null, trip: mapTrip(row), userName: row.user_name || 'ไม่ทราบผู้ใช้', department: row.department_name || '', vehiclePlate: row.vehicle_plate || null, vehicleType: row.vehicle_type || null, driverName: row.driver_name || null }; }
const bookingSelect = `SELECT b.*, b.vehicle_type AS requested_vehicle_type, u.full_name AS user_name, dpt.department_name AS department_name, v.plate_number AS vehicle_plate, v.vehicle_type_id AS vehicle_type, vt.type_name AS vehicle_type_label, du.full_name AS driver_name, tr.odometer_start, tr.odometer_end, tr.distance_km, tr.fuel_cost, tr.toll_count, tr.toll_cost, tr.notes, tr.receipts, tr.reported_by, tr.completed_at, tr.reported_at FROM bookings b LEFT JOIN users u ON u.id=b.user_id LEFT JOIN departments dpt ON dpt.id=u.department_id LEFT JOIN vehicles v ON v.id=b.vehicle_id LEFT JOIN vehicle_types vt ON vt.id=v.vehicle_type_id LEFT JOIN users du ON du.id=(SELECT user_id FROM drivers WHERE id=b.driver_id LIMIT 1) LEFT JOIN trip_reports tr ON tr.booking_id=b.id`;
async function poolWith(id) { const [rows] = await pool.execute('SELECT joined_booking_id FROM booking_pool WHERE booking_id=?', [id]); return rows.map(row => row.joined_booking_id); }
async function mapBookings(rows) { const output = []; for (const row of rows) output.push(mapBooking(row, await poolWith(row.id))); return output; }
async function bookingById(id) { const [rows] = await pool.execute(`${bookingSelect} WHERE b.id=?`, [id]); return rows.length ? (await mapBookings(rows))[0] : null; }

async function findUserByUsername(username) { const [r] = await pool.execute('SELECT u.*, d.department_name FROM users u LEFT JOIN departments d ON d.id=u.department_id WHERE u.username=? LIMIT 1', [username]); return mapUser(r[0]); }
async function findUserById(id) { const [r] = await pool.execute('SELECT u.*, d.department_name FROM users u LEFT JOIN departments d ON d.id=u.department_id WHERE u.id=? LIMIT 1', [id]); return mapUser(r[0]); }
async function listUsers() { const [r] = await pool.query('SELECT u.*, d.department_name FROM users u LEFT JOIN departments d ON d.id=u.department_id ORDER BY u.full_name'); return r.map(mapUser); }
async function listDepartments() { const [r] = await pool.query('SELECT id,department_name name FROM departments ORDER BY department_name'); return r; }
async function listVehicleTypes() { const [r] = await pool.query('SELECT id,type_name AS label,color FROM vehicle_types ORDER BY type_name'); return r; }
async function listVehicles() { const [r] = await pool.query('SELECT v.*, v.plate_number, d.phone AS driver_phone, du.full_name AS driver_name FROM vehicles v LEFT JOIN drivers d ON d.id=v.driver_id LEFT JOIN users du ON du.id=d.user_id ORDER BY v.plate_number'); return r.map(mapVehicle); }
async function findVehicleById(id) { const [r] = await pool.execute('SELECT v.*, v.plate_number, d.phone AS driver_phone, du.full_name AS driver_name FROM vehicles v LEFT JOIN drivers d ON d.id=v.driver_id LEFT JOIN users du ON du.id=d.user_id WHERE v.id=?', [id]); return mapVehicle(r[0]); }
async function createVehicle(data) { const id = genId('v'); await pool.execute('INSERT INTO vehicles (id,plate_number,vehicle_type_id,status,driver_id,fuel_card_no,fuel_limit,fuel_used,toll_card_no,toll_limit,toll_used,mileage) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', [id,data.plate,data.type,data.status || 'available',data.driverId || null,data.fuelCardNo || '',Number(data.fuelLimit)||0,Number(data.fuelUsed)||0,data.tollCardNo || '',Number(data.tollLimit)||0,Number(data.tollUsed)||0,Number(data.mileage)||0]); return findVehicleById(id); }
async function updateVehicle(id, patch) { const fields={plate:'plate_number',type:'vehicle_type_id',status:'status',driverId:'driver_id',fuelCardNo:'fuel_card_no',fuelLimit:'fuel_limit',fuelUsed:'fuel_used',tollCardNo:'toll_card_no',tollLimit:'toll_limit',tollUsed:'toll_used',mileage:'mileage'}; const set=[]; const values=[]; for (const [key,column] of Object.entries(fields)) if (patch[key] !== undefined) { set.push(`${column}=?`); values.push(['fuelLimit','fuelUsed','tollLimit','tollUsed','mileage'].includes(key) ? Number(patch[key])||0 : patch[key] || null); } if (set.length) { values.push(id); await pool.execute(`UPDATE vehicles SET ${set.join(',')} WHERE id=?`, values); } return findVehicleById(id); }
async function deleteVehicle(id) { const [r] = await pool.execute('DELETE FROM vehicles WHERE id=?', [id]); return r.affectedRows > 0; }

async function driverRows(where='', params=[]) { const [r] = await pool.execute(`SELECT d.*,u.username,u.full_name,v.id AS vehicle_id FROM drivers d LEFT JOIN users u ON u.id=d.user_id LEFT JOIN vehicles v ON v.driver_id=d.id ${where} ORDER BY u.full_name`, params); return r; }
async function listDrivers() { return (await driverRows()).map(mapDriver); }
async function findDriverById(id) { return mapDriver((await driverRows('WHERE d.id=?',[id]))[0]); }
async function findDriverByUserId(id) { return mapDriver((await driverRows('WHERE d.user_id=?',[id]))[0]); }
async function createDriver(data) { const id=genId('d'); let userId=null; const c=await pool.getConnection(); try { await c.beginTransaction(); if (data.username) { const [exists]=await c.execute('SELECT id FROM users WHERE username=?',[data.username]); if (exists.length) throw new Error('ชื่อผู้ใช้งานนี้ถูกใช้แล้ว กรุณาเลือกชื่ออื่น'); userId=genId('u'); await c.execute('INSERT INTO users (id,username,password,full_name,role,department_id,created_at) VALUES (?,?,?,?,?,?,?)',[userId,data.username,data.password||'123456',data.name,'driver',data.departmentId||null,new Date()]); } await c.execute('INSERT INTO drivers (id,user_id,phone,license_no) VALUES (?,?,?,?)',[id,userId,data.phone||'',data.licenseNo||'']); await c.commit(); } catch(e) { await c.rollback(); throw e; } finally { c.release(); } return findDriverById(id); }
async function updateDriver(id, patch) { const current=await findDriverById(id); if (!current) return null; if (patch.phone!==undefined || patch.licenseNo!==undefined) await pool.execute('UPDATE drivers SET phone=COALESCE(?,phone),license_no=COALESCE(?,license_no) WHERE id=?',[patch.phone ?? null,patch.licenseNo ?? null,id]); if (current.userId) await pool.execute('UPDATE users SET full_name=COALESCE(?,full_name),username=COALESCE(?,username),password=COALESCE(?,password) WHERE id=?',[patch.name ?? null,patch.username ?? null,patch.password ?? null,current.userId]); else if (patch.username) { const uid=genId('u'); await pool.execute('INSERT INTO users (id,username,password,full_name,role,department_id,created_at) VALUES (?,?,?,?,?,?,?)',[uid,patch.username,patch.password||'123456',patch.name||current.name,'driver',patch.departmentId||null,new Date()]); await pool.execute('UPDATE drivers SET user_id=? WHERE id=?',[uid,id]); } return findDriverById(id); }
async function deleteDriver(id) { const [r]=await pool.execute('DELETE FROM drivers WHERE id=?',[id]); return r.affectedRows>0; }

async function listBookings() { const [r]=await pool.query(`${bookingSelect} ORDER BY b.booking_date DESC,b.start_time`); return mapBookings(r); }
async function listApprovedBookings() { const [r]=await pool.query(`${bookingSelect} WHERE b.status IN ('approved','completed') ORDER BY b.booking_date DESC,b.start_time`); return mapBookings(r); }
async function listBookingsByUser(id) { const [r]=await pool.execute(`${bookingSelect} WHERE b.user_id=? ORDER BY b.booking_date DESC,b.start_time`,[id]); return mapBookings(r); }
async function listBookingsByDepartment(name) { const [r]=await pool.execute(`${bookingSelect} WHERE dpt.department_name=? ORDER BY b.booking_date DESC,b.start_time`,[name]); return mapBookings(r); }
async function listBookingsForEmployee(department) { const [r]=await pool.execute(`${bookingSelect} WHERE (dpt.department_name=? OR b.status IN ('approved','completed')) ORDER BY b.booking_date DESC,b.start_time`,[department]); return mapBookings(r); }
async function listBookingsByDriver(id) { const [r]=await pool.execute(`${bookingSelect} WHERE b.driver_id=? AND b.status IN ('approved','completed') ORDER BY b.booking_date DESC,b.start_time`,[id]); return mapBookings(r); }
async function findBookingById(id) { return bookingById(id); }
async function saveTrip(c,id,t) { await c.execute('INSERT INTO trip_reports (booking_id,odometer_start,odometer_end,distance_km,fuel_cost,toll_count,toll_cost,notes,receipts,reported_by,completed_at,reported_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE odometer_start=VALUES(odometer_start),odometer_end=VALUES(odometer_end),distance_km=VALUES(distance_km),fuel_cost=VALUES(fuel_cost),toll_count=VALUES(toll_count),toll_cost=VALUES(toll_cost),notes=VALUES(notes),receipts=VALUES(receipts),reported_by=VALUES(reported_by),completed_at=VALUES(completed_at),reported_at=VALUES(reported_at)',[id,t.odometerStart,t.odometerEnd,t.distanceKm,t.fuelCost,t.tollCount,t.tollCost,t.notes || null,JSON.stringify(t.receipts || []),t.reportedBy || null,sqlDate(t.completedAt),sqlDate(t.reportedAt)]); }
async function createBooking(data) { const id=genId('b'); const c=await pool.getConnection(); const trip={odometerStart:null,odometerEnd:null,distanceKm:null,fuelCost:null,tollCount:null,tollCost:null,completedAt:null}; try { await c.beginTransaction(); await c.execute('INSERT INTO bookings (id,user_id,vehicle_type,booking_date,start_time,end_time,destination,reason,job_detail,passengers,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',[id,data.userId,data.requestedVehicleType,data.date,data.startTime,data.endTime,data.destination,data.reason,data.jobDetail||'',Number(data.passengers)||1,'pending',new Date()]); await saveTrip(c,id,trip); await c.commit(); } catch(e) { await c.rollback(); throw e; } finally { c.release(); } return bookingById(id); }
async function updateBooking(id, patch) { const c=await pool.getConnection(); try { await c.beginTransaction(); const fields={userId:'user_id',date:'booking_date',startTime:'start_time',endTime:'end_time',destination:'destination',reason:'reason',jobDetail:'job_detail',passengers:'passengers',requestedVehicleType:'vehicle_type',status:'status',vehicleId:'vehicle_id',driverId:'driver_id',approvedBy:'approved_by',approvedAt:'approved_at',rejectReason:'reject_reason'}; const set=[]; const values=[]; for (const [key,column] of Object.entries(fields)) if (patch[key]!==undefined) { set.push(`${column}=?`); values.push(column === 'approved_at' ? sqlDate(patch[key]) : patch[key]||null); } if (set.length) { values.push(id); await c.execute(`UPDATE bookings SET ${set.join(',')} WHERE id=?`,values); } if (patch.trip) await saveTrip(c,id,patch.trip); if (patch.poolWith!==undefined) { await c.execute('DELETE FROM booking_pool WHERE booking_id=?',[id]); for (const pooled of patch.poolWith) await c.execute('INSERT INTO booking_pool (booking_id,joined_booking_id) VALUES (?,?)',[id,pooled]); } await c.commit(); } catch(e) { await c.rollback(); throw e; } finally { c.release(); } return bookingById(id); }
async function deleteBooking(id) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute('DELETE FROM booking_pool WHERE booking_id=? OR joined_booking_id=?', [id, id]);
    await connection.execute('DELETE FROM notifications WHERE booking_id=?', [id]);
    await connection.execute('DELETE FROM trip_reports WHERE booking_id=?', [id]);
    const [result] = await connection.execute('DELETE FROM bookings WHERE id=?', [id]);
    await connection.commit();
    return result.affectedRows > 0;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
async function findPossibleDuplicates(b) { const [r]=await pool.execute(`${bookingSelect} WHERE b.id<>? AND b.status='pending' AND b.booking_date=? AND (LOWER(REPLACE(b.destination,' ','')) LIKE CONCAT('%',LEFT(LOWER(REPLACE(?,' ','')),6),'%') OR NOT (b.end_time<=? OR b.start_time>=?))`,[b.id,b.date,b.destination,b.startTime,b.endTime]); return mapBookings(r); }
async function findVehicleConflict(vehicleId,date,start,end,exclude=[]) { const notIn=exclude.length ? `AND b.id NOT IN (${exclude.map(()=>'?').join(',')})` : ''; const [r]=await pool.execute(`${bookingSelect} WHERE b.status='approved' AND b.vehicle_id=? AND b.booking_date=? AND NOT (b.end_time<=? OR b.start_time>=?) ${notIn} LIMIT 1`,[vehicleId,date,start,end,...exclude]); return r.length ? (await mapBookings(r))[0] : null; }
async function getBookingAvailability(date, start, end, vehicleType, excludeId=null) {
  const exclude = excludeId ? 'AND b.id<>?' : '';
  const params = [vehicleType, date, start, end];
  if (excludeId) params.push(excludeId);
  const [[row]] = await pool.execute(`SELECT GREATEST(COUNT(DISTINCT v.id)-COUNT(DISTINCT b.id),0) availableCount FROM vehicles v LEFT JOIN bookings b ON b.booking_date=? AND b.status IN ('pending','approved','completed') AND NOT (b.end_time<=? OR b.start_time>=?) AND (b.vehicle_id=v.id OR (b.vehicle_id IS NULL AND b.vehicle_type=v.vehicle_type_id)) ${exclude} WHERE v.vehicle_type_id=? AND v.status='available'`, [date, start, end, ...(excludeId ? [excludeId] : []), vehicleType]);
  return Number(row.availableCount) || 0;
}
async function getDayOverview(date,start,end,excludeId) { const exclusion=excludeId?'AND b.id<>?':''; const [[count]]=await pool.execute(`SELECT SUM(status='approved') approvedCount,SUM(status='pending') pendingCount FROM bookings b WHERE booking_date=? ${exclusion}`,[date,...(excludeId?[excludeId]:[])]); const [rows]=await pool.execute(`SELECT v.id,v.plate_number plate,v.vehicle_type_id type,v.status,b.id conflict_id,b.start_time conflict_start,b.end_time conflict_end,b.destination,u.full_name conflict_user FROM vehicles v LEFT JOIN bookings b ON b.vehicle_id=v.id AND b.status='approved' AND b.booking_date=? AND NOT (b.end_time<=? OR b.start_time>=?) ${excludeId?'AND b.id<>?':''} LEFT JOIN users u ON u.id=b.user_id`,[date,start,end,...(excludeId?[excludeId]:[])]); const vehicles=rows.map(v=>({id:v.id,plate:v.plate,type:v.type,maintenance:v.status==='maintenance',busy:!!v.conflict_id,conflict:v.conflict_id?{bookingId:v.conflict_id,userName:v.conflict_user||'-',startTime:v.conflict_start,endTime:v.conflict_end,destination:v.destination}:null})); const available=vehicles.filter(v=>!v.maintenance&&!v.busy).length; return {date,requestedStart:start,requestedEnd:end,approvedCount:Number(count.approvedCount)||0,pendingCount:Number(count.pendingCount)||0,totalVehicles:vehicles.length,availableCount:available,vehicles,quotaFull:available===0}; }


async function listNotificationsByUser(id) {
  const [r] = await pool.execute(
    `SELECT
      notification_id AS id,
      user_id AS userId,
      title,
      notification_type AS type,
      message,
      booking_id AS relatedBookingId,
      is_read AS \`read\`,
      created_at AS createdAt
    FROM notifications
    WHERE user_id=?
    ORDER BY created_at DESC`,
    [id]
  );
  return r;
}

async function createNotification(d) {
  const now = new Date();

  const [result] = await pool.execute(
    `INSERT INTO notifications
      (user_id, booking_id, title, message, notification_type, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)`,
    [
      d.userId,
      d.relatedBookingId || null,
      d.title || 'แจ้งเตือน',
      d.message,
      d.type || null,
      now
    ]
  );

  return {
    id: result.insertId,
    userId: d.userId,
    title: d.title || 'แจ้งเตือน',
    type: d.type || null,
    message: d.message,
    relatedBookingId: d.relatedBookingId || null,
    read: false,
    createdAt: now
  };
}

async function markNotificationRead(id, userId) {
  const [r] = await pool.execute(
    'UPDATE notifications SET is_read=1 WHERE notification_id=? AND user_id=?',
    [id, userId]
  );

  if (!r.affectedRows) return null;

  const [rows] = await pool.execute(
    `SELECT
      notification_id AS id,
      user_id AS userId,
      title,
      notification_type AS type,
      message,
      booking_id AS relatedBookingId,
      is_read AS \`read\`,
      created_at AS createdAt
    FROM notifications
    WHERE notification_id=?`,
    [id]
  );

  return rows[0] || null;
}

async function markAllNotificationsRead(id) {
  await pool.execute(
    'UPDATE notifications SET is_read=1 WHERE user_id=?',
    [id]
  );
}

async function listAdminUserIds() { const [r]=await pool.query("SELECT id FROM users WHERE role='admin'"); return r.map(x=>x.id); }
async function listExpenses() { const [r]=await pool.query('SELECT id,vehicle_id vehicleId,expense_type type,expense_date date,amount,detail FROM expenses ORDER BY expense_date DESC'); return r; }
async function createExpense(d) { const id=genId('e'); const amount=Number(d.amount)||0; await pool.execute('INSERT INTO expenses (id,vehicle_id,expense_type,expense_date,amount,detail) VALUES (?,?,?,?,?,?)',[id,d.vehicleId,d.type,d.date,amount,d.detail||'']); if(d.type==='fuel') await pool.execute('UPDATE vehicles SET fuel_used=fuel_used+? WHERE id=?',[amount,d.vehicleId]); if(d.type==='toll') await pool.execute('UPDATE vehicles SET toll_used=toll_used+? WHERE id=?',[amount,d.vehicleId]); return (await listExpenses()).find(x=>x.id===id); }
async function removeExpensesByBooking() { }
async function reportSummaryByVehicle() { const [r]=await pool.query(`SELECT v.id vehicleId,v.plate_number plate,v.vehicle_type_id type,v.fuel_limit fuelLimit,v.fuel_used fuelUsed,v.toll_limit tollLimit,v.toll_used tollUsed,COALESCE(SUM(CASE WHEN e.expense_type='fuel' THEN e.amount ELSE 0 END),0) fuelExpense,COALESCE(SUM(CASE WHEN e.expense_type='toll' THEN e.amount ELSE 0 END),0) tollExpense,COALESCE(SUM(CASE WHEN e.expense_type='repair' THEN e.amount ELSE 0 END),0) repairExpense,COUNT(DISTINCT CASE WHEN b.status IN ('approved','completed') THEN b.id END) tripCount,COALESCE(SUM(CASE WHEN b.status IN ('approved','completed') THEN tr.distance_km ELSE 0 END),0) totalKm FROM vehicles v LEFT JOIN expenses e ON e.vehicle_id=v.id LEFT JOIN bookings b ON b.vehicle_id=v.id LEFT JOIN trip_reports tr ON tr.booking_id=b.id GROUP BY v.id`); return r.map(x=>({...x,fuelLimit:Number(x.fuelLimit),fuelUsed:Number(x.fuelUsed),tollLimit:Number(x.tollLimit),tollUsed:Number(x.tollUsed),fuelExpense:Number(x.fuelExpense),tollExpense:Number(x.tollExpense),repairExpense:Number(x.repairExpense),totalExpense:Number(x.fuelExpense)+Number(x.tollExpense)+Number(x.repairExpense),tripCount:Number(x.tripCount),totalKm:Number(x.totalKm)})); }
async function reportTripLog() { const [r]=await pool.query(`${bookingSelect} WHERE b.status IN ('approved','completed') ORDER BY b.booking_date DESC,b.start_time`); return mapBookings(r); }

module.exports = {findUserByUsername,findUserById,listUsers,listDepartments,listVehicleTypes,listVehicles,findVehicleById,createVehicle,updateVehicle,deleteVehicle,listDrivers,findDriverById,findDriverByUserId,createDriver,updateDriver,deleteDriver,listBookings,listApprovedBookings,listBookingsByUser,listBookingsByDepartment,listBookingsForEmployee,listBookingsByDriver,findBookingById,createBooking,updateBooking,deleteBooking,findPossibleDuplicates,findVehicleConflict,getBookingAvailability,getDayOverview,listNotificationsByUser,createNotification,markNotificationRead,markAllNotificationsRead,listAdminUserIds,listExpenses,createExpense,removeExpensesByBooking,reportSummaryByVehicle,reportTripLog};
