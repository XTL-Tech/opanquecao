'use strict';
const webhook=require('../lib/telegram-approval').handler;
const setup=require('../lib/telegram-setup');
module.exports=(req,res)=>req.query?.check==='1'?require('../lib/telegram-check')(req,res):
 req.query?.daily==='1'?require('../lib/telegram-daily').tick(req,res):
 req.query?.sector!==undefined?res.status(404).json({ok:false}):
 req.query?.setup==='1'?setup(req,res):req.method==='GET'?require('../lib/telegram-cash').cron(req,res):
 req.query?.bot!==undefined||process.env.TELEGRAM_DAILY_ENV?require("../lib/telegram-daily").handler(req,res,webhook):webhook(req,res);
