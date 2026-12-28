begin;
do $$
declare
  actor uuid := '00000000-0000-4000-8000-000000000001';
  tenant uuid := (select shop_id from public.shop_memberships where user_id=actor);
  other_shop uuid := (select shop_id from public.shop_memberships where user_id<>actor limit 1);
  initial_events bigint := (select count(*) from public.activity_events);
  initial_receipts bigint := (select count(*) from public.idempotency_records);
  submission uuid := gen_random_uuid();
  body jsonb := '{"kind":"expense","total":"2300","description":"Transport"}';
  first_event uuid;
  second_event uuid;
  caller text;
begin
  foreach caller in array array['anon','authenticated','kirana_app'] loop
    if has_function_privilege(caller,'private.post_transaction_core(uuid,uuid,uuid,jsonb,text)','execute') then
      raise exception 'Posting implementation exposed to %', caller;
    end if;
  end loop;
  if has_schema_privilege('kirana_writer','private','create')
    or exists (select from pg_roles where rolname='kirana_writer' and (rolsuper or rolbypassrls or rolcanlogin)) then
    raise exception 'Excess writer privilege';
  end if;
  if has_function_privilege('authenticated','private.post_voice_transaction(uuid,uuid,uuid,jsonb)','execute')
    or has_function_privilege('anon','private.post_voice_transaction(uuid,uuid,uuid,jsonb)','execute') then
    raise exception 'Voice command exposed';
  end if;
  set local role kirana_app;
  begin
    perform private.post_voice_transaction(actor,other_shop,submission,body);
    raise exception 'Cross-shop voice entry accepted';
  exception when insufficient_privilege then
    if sqlerrm <> 'Membership required' then raise; end if;
  end;
  begin
    perform private.post_transaction(actor,tenant,submission,body || '{"source":"voice"}');
    raise exception 'Forged voice source accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform private.post_voice_transaction(actor,tenant,submission,body || '{"source":"manual"}');
    raise exception 'Forged manual source accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform private.post_voice_transaction(actor,tenant,submission,'{"kind":"customer","name":"Ravi"}');
    raise exception 'Unsupported voice operation accepted';
  exception when invalid_parameter_value then null;
  end;
  -- A failed expense insert must roll back the preceding event and leave the key reusable.
  begin
    perform private.post_voice_transaction(actor,tenant,submission,body || '{"description":""}');
    raise exception 'Invalid expense accepted';
  exception when check_violation then null;
  end;
  first_event := private.post_voice_transaction(actor,tenant,submission,body);
  if first_event is distinct from private.post_voice_transaction(actor,tenant,submission,body) then
    raise exception 'Voice retry failed';
  end if;
  begin
    perform private.post_transaction(actor,tenant,submission,body);
    raise exception 'Changed source accepted';
  exception when raise_exception then
    if sqlerrm <> 'Submission changed' then raise; end if;
  end;
  second_event := private.post_transaction(actor,tenant,gen_random_uuid(),body);
  reset role;
  if (select count(*) from public.activity_events) <> initial_events + 2
    or (select count(*) from public.idempotency_records) <> initial_receipts + 2 then
    raise exception 'Unexpected event or receipt after failed or duplicate requests';
  end if;
  if (select source from public.activity_events where id=first_event) is distinct from 'voice'
    or (select source from public.activity_events where id=second_event) is distinct from 'manual' then
    raise exception 'Incorrect activity source';
  end if;
end;
$$;
rollback;
