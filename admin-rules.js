'use strict';
// Reglas para admins de Crix: se aplican en el servidor (baneos, juegos ocultos y bans injustos).
const RULES = [
  'No banear personas ni ocultar juegos porque te caen mal o no te gustan.',
  'Algo que parezca inapropiado NO se sanciona si no incumple una regla de uso.',
  'Se respeta la libertad de expresión de todos: usuarios, otros admins y vos mismo.',
  'No banear ni sacar a otro admin sin motivo.',
  'Todo baneo cita la regla incumplida y explica qué pasó.',
  'Prohibido resubir Crix entero a plataformas que le impongan reglas más restrictivas que sus Términos de Servicio. Resubir un juego suelto de Crix sí se puede.',
  'Incumplir esto permite que otros admins te baneen con justificación, y Crix te expulsa del programa de admins.',
  'Quien sufra un baneo injusto es desbaneado, recupera su proyecto y recibe una recompensa.',
];
const REWARD = 500;   // Crikets
const isOwner = u => !!u && String(u.username || '').toLowerCase() === 'crix';

module.exports = ({ getDB, save }) => {
  const entries = () => getDB().modLog || (getDB().modLog = []);
  const record = (type, admin, userId, extra) => {
    entries().push({ type, adminId: admin.id, userId, at: new Date().toISOString(), ...extra });
    save();
  };
  // Devuelve { err } o { banned } con los datos que pone el servidor (no el navegador).
  function checkBan(admin, target, b) {
    if (isOwner(target)) return { err: 'La cuenta principal de Crix no se puede banear' };
    const rule = String(b?.rule || ''), reason = String(b?.reason || '').trim().slice(0, 500);
    if (!(/^[1-9]$/.test(rule) || (rule === 'admin' && target.isAdmin)))
      return { err: 'Indicá la regla de uso incumplida (1 a 9, o "admin" si es un admin que rompió las reglas de admins)' };
    if (reason.length < 15) return { err: 'Explicá qué hizo (mínimo 15 caracteres). «Me cae mal» no es motivo.' };
    return { banned: { rule, reason, notes: String(b.notes || '').slice(0, 500), permanent: !!b.permanent,
      until: b.permanent ? null : b.until || null, bannedBy: admin.username, bannedById: admin.id, bannedAt: new Date().toISOString() } };
  }
  return { checkBan, record, entries };
};
Object.assign(module.exports, { RULES, REWARD, isOwner });
