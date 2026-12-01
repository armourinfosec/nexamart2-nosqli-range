#!/bin/sh
# M1 probe for Redis 8.2.11 (Query Engine + Lua). Usage (from app/):
#   docker run --rm --network none -v "$PWD/tools/probes:/probe:ro" redis:8.2.11-alpine sh /probe/run_redis.sh
M=/usr/local/lib/redis/modules
redis-server --daemonize yes --save '' --appendonly no --loadmodule $M/redisearch.so --loadmodule $M/rejson.so >/dev/null
sleep 1
r() { redis-cli --no-raw "$@"; }
say() { printf '%s => ' "$1"; shift; "$@" 2>&1 | tr '\n' ' '; echo; }

r FT.CREATE idx ON HASH PREFIX 1 nm2:prod: SCHEMA name TEXT WEIGHT 5 brand TAG category TAG status TAG audience TAG price NUMERIC SORTABLE >/dev/null
r HSET nm2:prod:A1 name "aurora desk lamp" brand "lumen" category home status published audience consumer price 49 >/dev/null
r HSET nm2:prod:A2 name "lamp shade" brand "lumen" category kitchen status published audience consumer price 19 >/dev/null
r HSET nm2:prod:U1 name "skyline drone" brand "aurion" category audio status upcoming audience consumer price 899 >/dev/null
r HSET nm2:prod:U2 name "lantern lamp pro" brand "lumen" category home status upcoming audience consumer price 129 >/dev/null
r HSET nm2:prod:T1 name "lamp bulk pack" brand "lumen" category home status published audience trade price 9 >/dev/null
sleep 1
say info_version r INFO server
say module_list r MODULE LIST
for d in 1 2 3; do
  say "d${d}_base_home_lam" r FT.SEARCH idx "@status:{published} @audience:{consumer} @category:{home} lam*" NOCONTENT DIALECT $d
  say "d${d}_inject_union_after_tag" r FT.SEARCH idx "@status:{published} @audience:{consumer} @category:{home} | @status:{upcoming} lam*" NOCONTENT DIALECT $d
  say "d${d}_inject_union_no_term" r FT.SEARCH idx "@status:{published} @audience:{consumer} @category:{home} | @status:{upcoming}" NOCONTENT DIALECT $d
  say "d${d}_inject_union_in_parens_tpl" r FT.SEARCH idx "(@status:{published} @audience:{consumer}) (@category:{home} | @status:{upcoming}) (lam*)" NOCONTENT DIALECT $d
  say "d${d}_category_first_union" r FT.SEARCH idx "@category:{home} | @status:{upcoming} @status:{published} @audience:{consumer} lam*" NOCONTENT DIALECT $d
  say "d${d}_star_term" r FT.SEARCH idx "@status:{published} @audience:{consumer} @category:{home} *" NOCONTENT DIALECT $d
done
say params_tag r FT.SEARCH idx "@status:{published} @category:{\$cat}" PARAMS 2 cat home NOCONTENT DIALECT 2
say params_tag_injection_literal r FT.SEARCH idx "@status:{published} @category:{\$cat}" PARAMS 2 cat "home} | @status:{upcoming" NOCONTENT DIALECT 2
say params_prefix r FT.SEARCH idx "@status:{published} @name:\$term*" PARAMS 2 term lam NOCONTENT DIALECT 2
say params_prefix_injection_literal r FT.SEARCH idx "@status:{published} @name:\$term*" PARAMS 2 term "x | @status:{upcoming}" NOCONTENT DIALECT 2
say params_term r FT.SEARCH idx "@status:{published} @name:(\$term)" PARAMS 2 term lamp NOCONTENT DIALECT 2

# ACL: a read-only search user
r ACL SETUSER shop_search on '>pw' '~nm2:prod:*' '%R~*' '+@read' '+@search' '-@write' '-@admin' '-@dangerous' >/dev/null
say acl_search_as_user redis-cli --no-raw --user shop_search --pass pw FT.SEARCH idx "lam*" NOCONTENT
say acl_write_denied redis-cli --no-raw --user shop_search --pass pw HSET nm2:prod:X name x

# Lua EVAL injection (RED-02) and the Functions fix
NS=nm2:red02:drop:aurora-x2-launch
r SET $NS:stock:AX2-ESP 0 >/dev/null
r SET $NS:stock:AX2-MILK 25 >/dev/null
r HSET $NS:reservations C-100001 1 >/dev/null
QTY="0 then end redis.call('HSET','$NS:reservations','C-104233','1') do return {1,0} end if false"
SCRIPT="local stock = tonumber(redis.call('GET', '$NS:stock:AX2-ESP') or '0')
if stock < $QTY then return {0, stock} end
if redis.call('HEXISTS', '$NS:reservations', 'C-104233') == 1 then return {-1, stock} end
redis.call('DECRBY', '$NS:stock:AX2-ESP', $QTY)
redis.call('HSET', '$NS:reservations', 'C-104233', $QTY)
return {1, stock - $QTY}"
say lua_benign_soldout r EVAL "local stock = tonumber(redis.call('GET', '$NS:stock:AX2-ESP') or '0') if stock < 1 then return {0, stock} end return {1, stock}" 0
say lua_injected r EVAL "$SCRIPT" 0
say lua_reservation_after r HGET $NS:reservations C-104233
say lua_stock_after r GET $NS:stock:AX2-ESP
r HDEL $NS:reservations C-104233 >/dev/null
FN="#!lua name=nm2drops
redis.register_function('reserve', function(keys, args)
  local qty = tonumber(args[2])
  if not qty or qty < 1 or qty > 2 then return {-2, 0} end
  local stock = tonumber(redis.call('GET', keys[1]) or '0')
  if stock < qty then return {0, stock} end
  if redis.call('HEXISTS', keys[2], args[1]) == 1 then return {-1, stock} end
  redis.call('DECRBY', keys[1], qty)
  redis.call('HSET', keys[2], args[1], qty)
  return {1, stock - qty}
end)"
say function_load r FUNCTION LOAD REPLACE "$FN"
say fcall_soldout r FCALL reserve 2 $NS:stock:AX2-ESP $NS:reservations C-104233 1
say fcall_injected_qty r FCALL reserve 2 $NS:stock:AX2-ESP $NS:reservations C-104233 "$QTY"
say fcall_ok r FCALL reserve 2 $NS:stock:AX2-MILK $NS:reservations C-104233 1
r ACL SETUSER drops_s on '>pw' '~nm2:red02:*' '+@read' '+@write' '+fcall' '-eval' '-evalsha' '-@admin' '-@dangerous' >/dev/null
say acl_secure_eval_denied redis-cli --no-raw --user drops_s --pass pw EVAL "return 1" 0
say acl_secure_fcall_ok redis-cli --no-raw --user drops_s --pass pw FCALL reserve 2 $NS:stock:AX2-MILK $NS:reservations C-200000 1
r ACL SETUSER drops_v on '>pw' '~nm2:red02:*' '+@read' '+@write' '+@scripting' '-@admin' '-@dangerous' >/dev/null
say acl_vuln_eval_other_ns redis-cli --no-raw --user drops_v --pass pw EVAL "return redis.call('GET','nm2:opr01:x')" 0
say busy_threshold_cfg r CONFIG GET busy-reply-threshold
redis-cli shutdown nosave >/dev/null 2>&1
