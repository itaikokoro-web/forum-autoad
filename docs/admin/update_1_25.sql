-- Обновление до 1.22.7: общих лимитов нет, лимиты задаются только конкретным пользователям (installs.limits).
update public.settings set value = '{}'::jsonb where key = 'limits';
