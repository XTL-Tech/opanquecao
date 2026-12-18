'use strict';
const webhook=require('../lib/telegram-approval').handler;
const setup=require('../lib/telegram-setup');
module.exports=(req,res)=>req.query?.sector!==undefined?require('../lib/telegram-sectors')(req,res):
 req.query?.setup==='1'?setup(req,res):req.method==='GET'?require('../lib/telegram-cash').cron(req,res):webhook(req,res);
