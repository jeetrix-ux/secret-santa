-- The anonymous chat is gone (it turned into people asking for their own
-- gifts), and the reveal is now only something the organiser triggers and sees,
-- so there's no reveal time any more.
--
-- The messages table stays so nothing already sent is destroyed; the API no
-- longer reads or writes it, and rows still go when their event is deleted.

alter table events drop column if exists reveal_at;
