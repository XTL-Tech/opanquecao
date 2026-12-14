'use strict';
const webhook=require('../lib/telegram-approval').handler;
const setup=require('../lib/telegram-setup');
module.exports=(req,res)=>req.query?.setup==='1'?setup(req,res):webhook(req,res);
