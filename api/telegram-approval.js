'use strict';
const webhook=require('../lib/telegram-approval').handler;
const setup=require('../lib/telegram-setup');
module.exports=(req,res)=>{
 if(req.query?.store_notice==='1')return require('../lib/telegram-store-notice').handler(req,res);
 if(req.query?.setup==='1')return setup(req,res);
 return req.method==='GET'?require('../lib/telegram-cash').cron(req,res):webhook(req,res);
};
