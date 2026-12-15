/* capycoins Christmas switch  (temporary seasonal event)
 *
 * One file controls the whole event. Pages include it with:
 *   <script src="christmas.js"></script>          (index.html, play.html)
 *   <script src="../christmas.js"></script>       (games/*.html)
 *
 * Then any page can ask:  if (window.CapyXmas && CapyXmas.on) { ...seasonal stuff... }
 *
 * To END the event: change END below (or delete this file / its <script> tags).
 * To TEST: open any page with ?xmas=on or ?xmas=off (remembered until ?xmas=reset).
 */
(function(){
  'use strict';
  var START='12-01', END='01-06';            // MM-DD, inclusive; the range may wrap over New Year
  var KEY='capycoins_xmas_override';
  function inSeason(){
    var d=new Date(), md=('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2);
    return START<=END ? (md>=START&&md<=END) : (md>=START||md<=END);
  }
  var override=null;
  try{
    var q=new URLSearchParams(location.search).get('xmas');
    if(q==='on'||q==='off') localStorage.setItem(KEY,q);
    else if(q==='reset') localStorage.removeItem(KEY);
    override=localStorage.getItem(KEY);
  }catch(e){}
  var on = override==='on' ? true : override==='off' ? false : inSeason();
  window.CapyXmas={on:on, inSeason:inSeason};
  if(on) document.documentElement.classList.add('xmas');
})();