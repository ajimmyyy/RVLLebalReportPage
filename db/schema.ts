import {sqliteTable,integer,text,index} from 'drizzle-orm/sqlite-core';
export const admins=sqliteTable('admins',{email:text().primaryKey(),uid:text().notNull().unique()});
export const records=sqliteTable('records',{key:text().primaryKey(),payload:text().notNull()});
export const revisions=sqliteTable('revisions',{revision:integer().primaryKey(),request:text().unique().notNull(),fingerprint:text().notNull()});
export const audit=sqliteTable('audit',{
 id:integer().primaryKey({autoIncrement:true}),at:integer().notNull(),actor:text().notNull(),
 action:text().notNull(),target:text().notNull(),code:integer().notNull()
},t=>[index('audit_time').on(t.at)]);
