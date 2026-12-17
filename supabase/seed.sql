insert into public.departments (name)
values
  ('Waste Management'),
  ('Works and Physical Planning'),
  ('Revenue and Finance'),
  ('Social Welfare'),
  ('Environmental Health'),
  ('Public Health'),
  ('Roads and Drainage'),
  ('Administration'),
  ('Other / Manual Review')
on conflict (name) do nothing;
