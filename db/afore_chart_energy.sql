begin;

create or replace function public.afore_chart_energy(
  plant text, first_day date, last_day date, resolution text
) returns table(bucket date, measurements jsonb)
language sql stable security invoker set search_path = ''
as $$
  with samples as (
    select sample_timestamp as stamp, sample -> 'measurements' as m
    from public.afore_telemetry_samples
    where site_id = plant and source = 'afore_solarman_v5'
      and sample_timestamp >= first_day::timestamp at time zone 'Europe/Rome'
      and sample_timestamp < last_day::timestamp at time zone 'Europe/Rome'
      and last_day - first_day between 1 and 366
      and resolution in ('day', 'month')
  ), intervals as (
    select stamp, m, lag(m) over ordered as previous,
      extract(epoch from stamp - lag(stamp) over ordered) as seconds
    from samples window ordered as (order by stamp)
  ), energy as (
    select date_trunc(resolution, stamp at time zone 'Europe/Rome')::date as period,
      metric.name, sum(
        (greatest(0, metric.sign * (m ->> metric.field)::numeric)
        + greatest(0, metric.sign * (previous ->> metric.field)::numeric)) * seconds / 7200000
      ) as kwh
    from intervals cross join (values
      ('solar', 'pv_power_w', 1), ('home', 'load_power_w', 1),
      ('grid', 'grid_import_w', 1), ('export', 'grid_export_w', 1),
      ('battery', 'battery_power_w', 1), ('batteryCharge', 'battery_power_w', -1),
      ('heatPump', 'heat_pump_power_w', 1), ('airConditioner', 'air_conditioner_power_w', 1),
      ('climate', 'climate_power_w', 1), ('jaecoo', 'jaecoo_power_w', 1)
    ) as metric(name, field, sign)
    where seconds > 0 and seconds <= 25
      and jsonb_typeof(m -> metric.field) = 'number'
      and jsonb_typeof(previous -> metric.field) = 'number'
    group by 1, 2
    union all
    select date_trunc(resolution, stamp at time zone 'Europe/Rome')::date,
      'soc', avg((m ->> 'battery_soc_pct')::numeric)
    from samples
    where jsonb_typeof(m -> 'battery_soc_pct') = 'number'
      and (m ->> 'battery_soc_pct')::numeric between 0 and 100
    group by 1
  )
  select period, jsonb_object_agg(name, kwh) from energy group by period order by period;
$$;

revoke all on function public.afore_chart_energy(text,date,date,text) from public, anon;
grant execute on function public.afore_chart_energy(text,date,date,text) to authenticated;
commit;
