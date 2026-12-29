// offline, the server side. How to use it: the top of client.js. What is kept on a phone, and how: worker.js.
//
//   GET /sw.js            worker.js. While the switch is on this wins over the app's own public/sw.js
//   GET /api/offline/on   { offline: true, owner }   the phone asks after every page load: any other answer
//                         takes the worker and all it kept off that phone. While `owner` is true no answer
//                         of this app is kept there.
'use strict';

const fs = require('fs');
const path = require('path');
const guard = require('./guard');

const WORKER = fs.readFileSync(path.join(__dirname, 'worker.js'));

function routes({ json, owner }) {
  const isOwner = (req) => !!(owner && typeof owner.isOwner === 'function' && owner.isOwner(req));
  return {
    'GET /sw.js': (req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Content-Length': WORKER.length, 'Cache-Control': 'no-store' });
      res.end(WORKER);
    },
    'GET /api/offline/on': guard.answer(json, (req, res) => json(res, { offline: true, owner: isOwner(req) }, 200, guard.PRIVATE)),
  };
}

module.exports = { routes };
